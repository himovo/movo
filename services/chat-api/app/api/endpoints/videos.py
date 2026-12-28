from datetime import timezone
from typing import Literal
from pydantic import BaseModel, Field
from io import BytesIO

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from PIL import Image

from app.api.principal import ApiPrincipal, require_api_principal
from app.core.db import get_db
from app.llm.configured_models import list_model_options, ModelConfigError
from app.product.extensions import get_product_extension
from app.services.videos.jobs import allowed, CAP, enqueue
from app.services.videos.recovery import retry_save
from app.utils.oss_uploader import AliyunOSSUploader

router = APIRouter(prefix="/videos")


def scope(principal):
    if principal.kind != "end_user":
        raise HTTPException(403)
    return {"main_id": principal.main_id, "user_id": principal.user_id, "admin": {"$exists": False}}


@router.get("/models")
async def models(principal: ApiPrincipal = Depends(require_api_principal)):
    scope(principal)
    tenant, user = principal.main_id, principal.user_id
    if not await allowed(tenant, user):
        return []
    options = await list_model_options(tenant, capability=CAP)
    policy = get_product_extension().model_access_policy
    if policy:
        options = await policy.filter_options(main_id=tenant, user_id=user, options=options, capability=CAP)
    return options


@router.post("")
async def create(prompt: str = Form(min_length=1, max_length=8000),
                 request_id: str = Form(pattern=r"^[\w-]{8,100}$"), model_id: str = Form(pattern=r"^[a-f0-9]{24}$"),
                 session: str = Form(default="", max_length=160), duration: int | None = Form(default=None, ge=1),
                 ratio: str = Form(default="", pattern=r"^(16:9|9:16|1:1|4:3|3:4)?$"),
                 resolution: str = Form(default="", pattern=r"^([0-9]{3,4}P|4K|[0-9]{3,4}x[0-9]{3,4})?$"),
                 image: UploadFile | None = File(default=None),
                 principal: ApiPrincipal = Depends(require_api_principal)):
    scope(principal)
    frame = None
    if image:
        data = await image.read(8 * 1024 * 1024 + 1)
        if len(data) > 8 * 1024 * 1024:
            raise HTTPException(413)
        try:
            with Image.open(BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as source:
                frame = {"mime": Image.MIME[source.format], "data": data}
                source.verify()
        except Exception:
            raise HTTPException(400, "invalid_image") from None
    try:
        key = await enqueue(principal.main_id, principal.user_id, "direct:" + request_id, prompt,
                            model_id=model_id, session=session, frame=frame,
                            duration=duration, resolution=resolution, ratio=ratio)
    except PermissionError:
        raise HTTPException(403, "video_unavailable") from None
    except (ValueError, ModelConfigError):
        raise HTTPException(400, "invalid_video_request") from None
    return {"id": key}


def present(job):
    result = {key: job.get(key) for key in ("status", "model", "model_id", "operation", "source_id", "message", "seconds", "resolution", "created_at", "session")}
    result["id"] = job["_id"]
    if job["status"] == "failed" and job.get("source_id"):
        result["input_error"] = job.get("last_error") in ("input_too_large", "source_unreachable", "invalid_upload_policy")
    result["created_at"] = job["created_at"].replace(tzinfo=timezone.utc)
    if job["status"] == "save_failed":
        result["can_retry_save"] = bool(job.get("provider_id") or job.get("source_expires"))
    if job["status"] == "completed":
        result["object_path"] = job["object_path"]
        result["url"] = AliyunOSSUploader().sign_url(job["object_path"], expires=3600)
    return result


@router.get("/history")
async def has_history(principal: ApiPrincipal = Depends(require_api_principal)):
    return {"exists": bool(await get_db().video_tasks.find_one(scope(principal), {"_id": 1}))}


@router.get("")
async def history(session: str | None = None, principal: ApiPrincipal = Depends(require_api_principal)):
    query = scope(principal)
    if session is not None:
        query["session"] = session
    cursor = get_db().video_tasks.find(query, {"frame": 0, "source": 0, "prompt": 0}).sort("created_at", -1)
    return [present(job) for job in await cursor.to_list(length=100)]


@router.post("/{key}/cancel")
async def cancel(key: str, principal: ApiPrincipal = Depends(require_api_principal)):
    result = await get_db().video_tasks.update_one({**scope(principal), "_id": key, "status": "queued"},
        {"$set": {"status": "cancelled"}, "$unset": {"lease": "", "frame": "", "prompt": ""}})
    if not result.matched_count:
        raise HTTPException(409, "already_submitted")
    return {"status": "cancelled"}


@router.post("/{key}/retry-save")
async def retry_video_save(key: str, principal: ApiPrincipal = Depends(require_api_principal)):
    if not await retry_save(get_db(), {**scope(principal), "_id": key}):
        raise HTTPException(409, "save_retry_unavailable")
    return {"status": "saving"}


class EditVideo(BaseModel):
    prompt: str = Field(min_length=1, max_length=8000)
    request_id: str = Field(pattern=r"^[\w-]{8,100}$")
    model_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    operation: Literal["edit", "reference", "extend"]


@router.post("/{key}/edit")
async def edit_video(key: str, body: EditVideo, principal: ApiPrincipal = Depends(require_api_principal)):
    scope(principal)
    if not key:
        raise HTTPException(400, "missing_source")
    try:
        result = await enqueue(principal.main_id, principal.user_id, f"edit:{key}:{body.request_id}",
                               body.prompt, model_id=body.model_id, source_id=key, operation=body.operation)
    except PermissionError:
        raise HTTPException(403, "video_unavailable") from None
    except (ValueError, ModelConfigError) as exc:
        raise HTTPException(400, "input_duration" if str(exc) == "input_duration" else "invalid_video_request") from None
    return {"id": result}


@router.get("/{key}")
async def video_status(key: str, principal: ApiPrincipal = Depends(require_api_principal)):
    job = await get_db().video_tasks.find_one({**scope(principal), "_id": key})
    if not job:
        raise HTTPException(404)
    return present(job)
