"""Queue bounded batches of existing documents for index upgrades."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.product.authorization import scoped
from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.api.routes.knowledge_documents import _request_document_parse
from app.api.routes.knowledge_settings import get_effective_parse_settings

router = APIRouter()


class RebuildBatchRequest(BaseModel):
    knowledgeBaseId: str = Field(min_length=1)
    afterId: str = ""
    limit: int = Field(default=25, ge=1, le=50)


@router.post("/rebuild-batch")
async def rebuild_knowledge_batch(
    payload: RebuildBatchRequest,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    main_id = str(current_user.get("main_id") or "default")
    db = get_db()
    query: dict[str, Any] = {
        "main_id": main_id, "knowledge_base_id": payload.knowledgeBaseId,
        "deleted_at": None, "storage_key": {"$ne": ""},
    }
    if payload.afterId:
        query["_id"] = {"$gt": payload.afterId}
    documents = await db.knowledge_documents.find(scoped(current_user, "knowledge/documents:write", query)).sort("_id", 1).limit(payload.limit).to_list(length=payload.limit)
    parse_settings = await get_effective_parse_settings(main_id)
    queued: list[str] = []
    failed: list[str] = []
    for document in documents:
        document_id = str(document.get("_id") or "")
        if document.get("parse_status") in {"queued", "running"} or document.get("index_status") in {"queued", "running"}:
            continue
        generation_id = uuid.uuid4().hex
        try:
            job_id = _request_document_parse(
                {**document, "pending_generation_id": generation_id},
                min_chunk_size=parse_settings["minChunkSize"],
                chunk_size=parse_settings["chunkSize"],
                chunk_overlap=parse_settings["chunkOverlap"],
            )
        except Exception:
            failed.append(document_id)
            continue
        result = await db.knowledge_documents.update_one(
            {"_id": document_id, "main_id": main_id, "deleted_at": None},
            {"$set": {
                "parse_job_id": job_id, "pending_generation_id": generation_id,
                "parse_status": "queued", "chunk_status": "queued",
                "index_status": "not_started", "index_job_id": "",
            }},
        )
        if result.matched_count:
            queued.append(document_id)
        else:
            failed.append(document_id)
    return {
        "queuedDocumentIds": queued, "failedDocumentIds": failed,
        "nextCursor": str(documents[-1].get("_id") or "") if len(documents) == payload.limit else "",
    }
