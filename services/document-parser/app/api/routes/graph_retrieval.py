"""Service-authenticated graph retrieval, separate from admin graph browsing."""

from fastapi import APIRouter, Depends
from starlette.concurrency import run_in_threadpool
from app.core.security import verify_service_token
from app.domain.jobs import RetrievalSearchRequest
from app.services.graph_retrieval import search_graph_evidence

router = APIRouter()


@router.post('/retrieval/graph')
async def graph_retrieval(payload: RetrievalSearchRequest, _: None = Depends(verify_service_token)) -> dict:
    return await run_in_threadpool(search_graph_evidence, payload.mainId, payload.query, 100, payload.filters.get("documentIds"))
