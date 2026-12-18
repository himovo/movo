from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from starlette.concurrency import run_in_threadpool

from app.core.security import verify_service_token
from app.domain.jobs import RetrievalSearchRequest
from app.services.embedding_provider import EmbeddingProviderError
from app.services.retrieval_service import search_knowledge
from app.services.vector_store import VectorStoreError

router = APIRouter()


@router.post("/retrieval/search")
async def search_retrieval(
    payload: RetrievalSearchRequest,
    _: None = Depends(verify_service_token),
) -> dict:
    try:
        return await run_in_threadpool(search_knowledge, payload)
    except EmbeddingProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except VectorStoreError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
