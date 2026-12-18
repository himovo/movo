"""Authenticated graph job submission."""

from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.config import settings
from app.core.security import verify_service_token
from app.tasks.graph_generation import graph_generation_task, graph_remove_task

router = APIRouter()


class GraphJobRequest(BaseModel):
    mainId: str
    documentId: str
    generationId: str
    config: dict


@router.post("/jobs/graph-generate", status_code=status.HTTP_202_ACCEPTED)
async def submit_graph_job(payload: GraphJobRequest, _: None = Depends(verify_service_token)) -> dict[str, str]:
    if not payload.config.get("graph", {}).get("enabled"):
        raise HTTPException(status_code=400, detail="Knowledge graph is disabled")
    job_id = f"graph_{uuid4().hex}"
    try:
        graph_generation_task.apply_async(args=[payload.mainId, payload.documentId, payload.generationId, payload.config],
                                          task_id=job_id, queue=settings.celery_queue)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Graph job queue unavailable") from exc
    return {"jobId": job_id, "status": "queued"}


class GraphRemoveRequest(BaseModel):
    mainId: str
    documentId: str


@router.post("/jobs/graph-remove", status_code=status.HTTP_202_ACCEPTED)
async def submit_graph_removal(payload: GraphRemoveRequest, _: None = Depends(verify_service_token)) -> dict[str, str]:
    job_id = f"graph_remove_{uuid4().hex}"
    try:
        graph_remove_task.apply_async(args=[payload.mainId, payload.documentId], task_id=job_id,
                                      queue=settings.celery_queue)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Graph removal queue unavailable") from exc
    return {"jobId": job_id, "status": "queued"}
