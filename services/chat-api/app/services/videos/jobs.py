from datetime import datetime, timezone
from hashlib import sha256
import json

from app.core.db import get_db
from .inputs import original, validate_source
from app.llm.configured_models import get_default_model_config_by_capability, get_model_config_by_capability
from app.product.extensions import get_product_extension
from app.governance.position_policy import MongoEmployeePolicyResolver

CAP = "video_generation"


async def allowed(tenant, user):
    return (await MongoEmployeePolicyResolver().resolve(tenant, user)).allows_capability(CAP)


async def resolve(tenant, user, model_id="", *, admin=False):
    policy = get_product_extension().model_access_policy
    if policy and not admin:
        selected = await policy.resolve_model_id(main_id=tenant, user_id=user, model_id=model_id or None, capability=CAP)
        if model_id and str(selected or "") != model_id:
            raise PermissionError("video_unavailable")
        model_id = selected
    if model_id:
        config = await get_model_config_by_capability(model_id, tenant, capability=CAP)
    else:
        config = await get_default_model_config_by_capability(tenant, capability=CAP)
    if not config or not config.get("media", {}).get("video"):
        return None
    return config


def fingerprint(config):
    fields = [config[k] for k in ("model_name", "base_url", "id")] + [config["media"]["video"]]
    return sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()


async def enqueue(tenant, user, request_id, prompt, *, model_id="", session="", message="", frame=None, **params):
    if not await allowed(tenant, user):
        raise PermissionError("video_unavailable")
    config = await resolve(tenant, user, model_id)
    if not config:
        raise ValueError("video_unavailable")
    opt = config["media"]["video"]
    if not prompt.strip() or len(prompt) > 8000 or (frame and not opt["firstFrame"]):
        raise ValueError("invalid_video_request")
    if params.get("source_id"):
        source = await original(get_db(), tenant, user, params["source_id"])
        validate_source(opt, params.get("operation"), source)
        params["input_seconds"] = source.get("seconds")
        session, message = source.get("session", ""), source.get("message", "")
    elif params.get("operation"):
        raise ValueError("missing_source")
    seconds = params.get("duration") or opt.get("duration")
    if seconds and not 1 <= seconds <= opt["maxDuration"]:
        raise ValueError("duration_limit")
    now = datetime.now(timezone.utc)
    key = sha256(json.dumps([tenant, user, session, request_id]).encode()).hexdigest()
    job = dict(main_id=tenant, user_id=user, session=session, message=message, prompt=prompt,
               frame=frame, model_id=config["id"], model=config["model_name"], fingerprint=fingerprint(config),
               status="queued", created_at=now, due=now, **params)
    await get_db().video_tasks.update_one({"_id": key}, {"$setOnInsert": job}, upsert=True)
    return key


async def generate_video(arguments, context):
    key = await enqueue(context.tenant_id, context.user_id, "turn:" + (context.message_id or context.action_id),
                        arguments["prompt"], session=context.conversation_id, message=context.message_id,
                        duration=arguments.get("duration"), ratio=arguments.get("ratio"))
    return {"task_id": key, "status": "submitted", "message": "Track this task in Videos. Do not submit again."}


def definition():
    return dict(capability_ref="video.generate@v1", tool_name="generate_video", domain="video",
                display_name="Generate video", risk_level="write",
                description="Submit one asynchronous video only when the user requests an actual video. "
                "Use a complete prompt. Do not call for scripts or advice. The Videos panel shows progress "
                "and playback automatically. Report submission, never claim completion or invent a link.",
                input_schema={"type": "object", "additionalProperties": False, "required": ["prompt"],
                              "properties": {"prompt": {"type": "string", "minLength": 1, "maxLength": 8000},
                                             "duration": {"type": "integer", "minimum": 1, "maximum": 3600},
                                             "ratio": {"type": "string", "enum": ["16:9", "9:16", "1:1", "4:3", "3:4"]}}},
                output_schema={"type": "object", "properties": {k: {"type": "string"} for k in ("task_id", "status", "message")}})
