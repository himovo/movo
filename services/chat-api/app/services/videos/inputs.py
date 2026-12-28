"""Resolve source videos only from completed tasks owned by this principal."""
import asyncio
import re
from urllib.parse import urlsplit
from uuid import uuid4

from app.utils.oss_uploader import AliyunOSSUploader


async def original(db, tenant, user, source_id):
    job = await db.video_tasks.find_one({
        "_id": source_id, "main_id": tenant, "user_id": user, "status": "completed",
        "admin": {"$exists": False},
    })
    if not job or not job.get("object_path"):
        raise PermissionError("video_unavailable")
    return job


def validate_source(options, operation, source):
    if options["protocol"] not in ("dashscope", "custom") or operation not in options.get("operations", []):
        raise ValueError("unsupported_operation")
    seconds = source.get("seconds")
    if options["protocol"] == "dashscope" and seconds is not None and not 2 <= seconds <= 45:
        raise ValueError("input_duration")
    if operation == "edit" and seconds and seconds > options["maxDuration"]:
        raise ValueError("input_duration")


async def source_url(db, client, config, task):
    source = await original(db, task["main_id"], task["user_id"], task["source_id"])
    options = config["media"]["video"]
    validate_source(options, task["operation"], source)
    storage = AliyunOSSUploader()
    path = source["object_path"]
    dash = options["protocol"] == "dashscope"
    if storage.storage_backend == "local":
        file = storage.local_file_path(path)
        size = file.stat().st_size
        if dash and options.get("temporaryUpload"):
            return await upload(client, config, file, size)
    elif dash:
        size = (await asyncio.to_thread(storage.bucket.head_object, path)).content_length
    if dash and size > 200 * 1024**2:
        raise ValueError("input_too_large")
    url = storage.sign_url(path, expires=max(3600, options["timeout"]))
    if urlsplit(url).scheme not in ("https", "http"):
        raise ValueError("source_unreachable")
    return url


async def upload(client, config, file, size):
    if size > 200 * 1024**2:
        raise ValueError("input_too_large")
    base = re.sub(r"/(?:compatible-mode/v1|api/v1)$", "", config["base_url"].rstrip("/"))
    response = await client.get(base + "/api/v1/uploads",
                                params={"action": "getPolicy", "model": config["model_name"]},
                                headers={"Authorization": "Bearer " + config["api_key"]})
    response.raise_for_status()
    policy = response.json()["data"]
    host = urlsplit(policy["upload_host"])
    if (host.scheme != "https" or not (host.hostname or "").endswith(".aliyuncs.com")
            or host.username or host.password or host.port not in (443, None)
            or policy["x_oss_object_acl"] != "private"):
        raise ValueError("invalid_upload_policy")
    if size > float(policy.get("max_file_size_mb", 200)) * 1024**2:
        raise ValueError("input_too_large")
    name = uuid4().hex + ".mp4"
    key = policy["upload_dir"].rstrip("/") + "/" + name
    fields = {"OSSAccessKeyId": policy["oss_access_key_id"], "Signature": policy["signature"],
              "policy": policy["policy"], "key": key, "success_action_status": "200",
              "x-oss-object-acl": "private", "x-oss-forbid-overwrite": "true"}
    with file.open("rb") as stream:
        result = await client.post(policy["upload_host"], data=fields,
                                   files={"file": (name, stream, "video/mp4")}, follow_redirects=False)
    result.raise_for_status()
    return "oss://" + key
