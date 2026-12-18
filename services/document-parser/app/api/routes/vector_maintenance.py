from __future__ import annotations

from fastapi import APIRouter, Depends

from app.core.security import verify_service_token
from app.domain.jobs import DeleteDocumentVectorsRequest, DeleteChunkVectorsRequest, CleanupDocumentVectorsRequest
from app.services.vector_store import get_vector_store
from app.services.question_index import question_store

router = APIRouter()


@router.post("/vectors/documents/delete")
async def delete_document_vectors(
    payload: DeleteDocumentVectorsRequest,
    _: None = Depends(verify_service_token),
) -> dict[str, int | str]:
    config = dict(payload.config or {})
    vector_store = get_vector_store(config)
    deleted = vector_store.delete_document_chunks(
        main_id=payload.mainId,
        document_id=payload.documentId,
    )
    deleted += question_store(vector_store).delete_document_chunks(
        main_id=payload.mainId, document_id=payload.documentId,
    )
    return {
        "documentId": payload.documentId,
        "deleted": deleted,
        "vectorStoreType": "weaviate",
        "collectionName": vector_store.collection,
    }


@router.post("/vectors/chunks/delete")
async def delete_chunk_vectors(
    payload: DeleteChunkVectorsRequest,
    _: None = Depends(verify_service_token),
) -> dict[str, int]:
    store = get_vector_store(dict(payload.config or {}))
    deleted = store.delete_chunk_ids(
        main_id=payload.mainId, document_id=payload.documentId, chunk_ids=payload.chunkIds,
    )
    return {"deleted": deleted}


@router.post("/vectors/documents/cleanup")
async def cleanup_document_vectors(
    payload: CleanupDocumentVectorsRequest,
    _: None = Depends(verify_service_token),
) -> dict[str, int]:
    from app.services.generation_retention import protected_generations
    if protected_generations(payload.mainId, payload.documentId) - {payload.activeGenerationId}:
        return {'deleted': 0}
    store = get_vector_store(dict(payload.config or {}))
    deleted = sum(index.delete_obsolete_chunks(
        main_id=payload.mainId, document_id=payload.documentId,
        active_generation_id=payload.activeGenerationId,
    ) for index in (store, question_store(store)))
    return {"deleted": deleted}
