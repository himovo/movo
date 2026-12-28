"""Map configured video APIs to a single submit/poll contract."""
import base64
import json
import re
from urllib.parse import urlsplit


def field(data, path):
    for key in path.split("."):
        if isinstance(data, list) and key.isdigit() and int(key) < len(data):
            data = data[int(key)]
        elif isinstance(data, dict):
            data = data.get(key)
        else:
            return None
    return data


def assign(data, path, value):
    *prefix, key = path.split(".")
    for part in prefix:
        data = data.setdefault(part, {})
    data[key] = value


def request(config, task, frame=None, video_url=None):
    opts = config["media"]["video"]
    kind = opts["protocol"]
    base = config["base_url"].rstrip("/")
    headers = {"Authorization": "Bearer " + config["api_key"]}
    dash = kind == "dashscope"
    if dash:
        base = re.sub(r"/(?:compatible-mode/v1|api/v1)$", "", base) + "/api/v1"
    key = task.get("provider_id")
    if key:
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,256}", key):
            raise ValueError("invalid_task_id")
        path = "/tasks/{task_id}" if dash else opts["query"] if kind == "custom" else "/videos/{task_id}"
        return "GET", base + path.replace("{task_id}", key), dict(headers=headers)
    model, prompt = config["model_name"], task["prompt"]
    params = json.loads(opts.get("extra") or "{}")
    for name in ("resolution", "duration", "ratio"):
        value = task.get(name) or opts.get(name)
        if value:
            params[name] = value
    if not params.get("duration") and opts["maxDuration"] < 45:
        params["duration"] = min(5, opts["maxDuration"])
    if params.get("duration", 0) > opts["maxDuration"]:
        raise ValueError("duration_limit")
    if frame and not opts["firstFrame"]:
        raise ValueError("unsupported_frame")
    operation = task.get("operation")
    if operation or video_url:
        if not video_url or operation not in opts.get("operations", []) or kind == "openai":
            raise ValueError("unsupported_operation")
    if kind == "openai":
        seconds = params.pop("duration", None)
        if seconds:
            params["seconds"] = str(seconds)
        size, ratio = params.pop("resolution", ""), params.pop("ratio", "")
        if size:
            size = {"720P": "720x1280" if ratio == "9:16" else "1280x720",
                    "1080P": "1080x1920" if ratio == "9:16" else "1920x1080"}.get(size.upper(), size)
            params["size"] = size
        files = {k: (None, str(v)) for k, v in dict(params, model=model, prompt=prompt).items()}
        if frame:
            files["input_reference"] = ("frame", *frame)
        return "POST", base + "/videos", dict(headers=headers, files=files)
    source = f"data:{frame[1]};base64," + base64.b64encode(frame[0]).decode() if frame else ""
    if dash:
        params.setdefault("reference_task_type", "auto")
        headers["X-DashScope-Async"] = "enable"
        payload = dict(model=model, input={"prompt": prompt}, parameters=params)
        if video_url:
            params["reference_task_type"] = operation
            if operation in ("edit", "extend"):
                params["ratio"] = "adaptive"
            if operation == "edit":
                params["duration"] = -1
            if video_url.startswith("oss://"):
                headers["X-DashScope-OssResourceResolve"] = "enable"
            payload["input"]["media"] = [{"type": "reference_video", "url": video_url}]
        elif source:
            payload["input"]["media"] = [{"type": "first_frame", "url": source}]
        path = "/services/aigc/video-generation/video-synthesis"
    else:
        payload = dict(params, model=model)
        assign(payload, opts["promptField"], prompt)
        if video_url:
            assign(payload, opts["videoField"], video_url)
            assign(payload, opts["operationField"], operation)
        elif source:
            assign(payload, opts["imageField"], source)
        path = opts["submit"]
    return "POST", base + path, dict(headers=headers, json=payload)


def parse(config, data, key=""):
    opts = config["media"]["video"]
    kind = opts["protocol"]
    usage = data.get("usage") or {}
    if kind == "dashscope":
        info = data.get("output") or {}
        status, key, url = info.get("task_status"), info.get("task_id") or key, info.get("video_url")
        duration = usage.get("output_video_duration") or usage.get("video_duration") or info.get("duration") or usage.get("duration")
    elif kind == "openai":
        status, key, url = data.get("status"), data.get("id") or key, ""
        duration = data.get("seconds")
    else:
        key = field(data, opts["taskPath"]) or key
        status, url = field(data, opts["statusPath"]), field(data, opts["urlPath"])
        duration = field(data, opts["secondsPath"])
    status = str(status or "").lower()
    success = {x.strip().lower() for x in opts.get("success", "completed,succeeded").split(",")}
    failure = {x.strip().lower() for x in opts.get("failure", "failed,canceled,cancelled").split(",")}
    if status in failure or status in {"unknown", "error"}:
        return {"status": "failed"}
    if status in success or (not status and url):
        if kind == "openai" and key and re.fullmatch(r"[\w-]+", str(key)):
            url = config["base_url"].rstrip("/") + f"/videos/{key}/content"
        if not url or not urlsplit(url).hostname:
            raise ValueError("missing_result")
        sr = usage.get("SR")
        if sr:
            usage["resolution"] = "4K" if str(sr) == "2160" else f"{sr}P"
        return dict(status="saving", source=url, seconds=duration, usage=usage,
                    **({"provider_id": str(key)} if key else {}),
                    actual_resolution=usage.get("resolution") or usage.get("size") or data.get("size"))
    if not key:
        raise ValueError("missing_task_id")
    return dict(status="running", provider_id=str(key))
