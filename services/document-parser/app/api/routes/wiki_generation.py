"""Internal job submission for organization Wiki extraction."""

from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.config import settings
from app.core.security import verify_service_token
from app.tasks.wiki_generation import wiki_generation_task, wiki_tree_rebuild_task

router = APIRouter()


class WikiJobRequest(BaseModel):
    mainId: str
    documentId: str
    generationId: str = ""
    config: dict


@router.post("/jobs/wiki-generate", status_code=status.HTTP_202_ACCEPTED)
async def submit_wiki_job(payload: WikiJobRequest, _: None = Depends(verify_service_token)) -> dict[str, str]:
    if not payload.config.get("wiki", {}).get("enabled"):
        raise HTTPException(status_code=400, detail="Wiki is disabled")
    job_id = f"wiki_{uuid4().hex}"
    try:
        wiki_generation_task.apply_async(args=[payload.mainId, payload.documentId, payload.generationId, payload.config], task_id=job_id, queue=settings.celery_queue)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Wiki job queue unavailable") from exc
    return {"jobId": job_id, "status": "queued"}


class WikiTreeJobRequest(BaseModel):
    mainId: str
    config: dict


@router.post("/jobs/wiki-tree-rebuild", status_code=status.HTTP_202_ACCEPTED)
async def submit_wiki_tree_job(payload: WikiTreeJobRequest, _: None = Depends(verify_service_token)) -> dict[str, str]:
    if not payload.config.get("wiki", {}).get("enabled"):
        raise HTTPException(status_code=400, detail="Wiki is disabled")
    job_id = f"wiki_tree_{uuid4().hex}"
    try:
        wiki_tree_rebuild_task.apply_async(args=[payload.mainId, payload.config], task_id=job_id, queue=settings.celery_queue)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Wiki job queue unavailable") from exc
    return {"jobId": job_id, "status": "queued"}
