from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.repositories.model_repository import find_instance_by_id

router = APIRouter()


class Probe(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)


@router.post("/instances/{instance_id}/test-video")
async def test_video(instance_id: str, body: Probe, user=Depends(get_current_admin_user)):
    tenant = str(user.get("main_id", "default"))
    model = await find_instance_by_id(instance_id, tenant)
    if not model or "video_generation" not in model["capabilities"] or model["status"] != "active":
        raise HTTPException(400, "video_unavailable")
    now = datetime.now(timezone.utc)
    task = dict(_id=uuid4().hex, main_id=tenant, user_id="admin_model_test", admin=str(user["_id"]),
                model_id=instance_id, prompt=body.prompt, status="queued", due=now, created_at=now)
    await get_db().video_tasks.insert_one(task)
    return {"id": task["_id"]}


@router.get("/video-tests/{task_id}")
async def video_result(task_id: str, user=Depends(get_current_admin_user)):
    task = await get_db().video_tasks.find_one(dict(_id=task_id, main_id=str(user.get("main_id", "default")),
                                                   admin=str(user["_id"])))
    if not task:
        raise HTTPException(404)
    return {"status": task["status"], "url": task.get("test_url"),
            "can_retry_save": task["status"] == "save_failed" and bool(task.get("provider_id") or task.get("source_expires"))}


@router.post("/video-tests/{task_id}/retry-save")
async def retry_test_save(task_id: str, user=Depends(get_current_admin_user)):
    now = datetime.now(timezone.utc)
    result = await get_db().video_tasks.update_one(
        {"_id": task_id, "main_id": str(user.get("main_id", "default")), "admin": str(user["_id"]),
         "status": "save_failed", "$or": [
             {"provider_id": {"$type": "string", "$ne": ""}},
             {"source": {"$type": "string", "$ne": ""}, "source_expires": {"$gt": now}},
         ]},
        {"$set": {"status": "saving", "due": now, "errors": 0},
         "$unset": {"lease": "", "last_error": "", "source_expires": ""}},
    )
    if not result.matched_count:
        raise HTTPException(409, "save_retry_unavailable")
    return {"status": "saving"}
