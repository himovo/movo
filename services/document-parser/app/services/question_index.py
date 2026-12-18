"""Index generated questions separately and resolve hits to evidence chunks."""

from __future__ import annotations

import logging
from typing import Any

from app.core.db import get_db
from app.services.embedding_provider import embed_texts
from app.services.generated_questions import generate_questions
from app.services.vector_store import WeaviateVectorStore

logger = logging.getLogger(__name__)


def question_store(chunk_store: WeaviateVectorStore) -> WeaviateVectorStore:
    store = WeaviateVectorStore({
        "endpoint": chunk_store.endpoint,
        "collectionName": f"{chunk_store.collection}Questions",
        "distanceMetric": chunk_store.distance,
        "apiKey": chunk_store.api_key,
    })
    return store


def index_questions(chunks: list[dict[str, Any]], config: dict[str, Any], chunk_store: WeaviateVectorStore) -> int:
    if not (config.get("questionGeneration") or {}).get("enabled"):
        return 0
    store = question_store(chunk_store)
    store.ensure_schema()
    aliases: list[dict[str, Any]] = []
    for chunk in chunks:
        try:
            questions = generate_questions(chunk, config)
        except Exception as exc:
            logger.warning("Question generation failed for chunk %s: %s", chunk.get("chunk_id"), type(exc).__name__)
            continue
        for index, question in enumerate(questions):
            aliases.append({
                **chunk,
                "chunk_id": f"{chunk['chunk_id']}_q{index + 1}",
                "text": question,
                "contextual_text": question,
                "content_type": "generated_question",
                "source_chunk_ids": [str(chunk["chunk_id"])],
            })
    if not aliases:
        return 0
    vectors = embed_texts([str(alias["text"]) for alias in aliases], config)
    store.upsert_chunks(aliases, vectors)
    return len(aliases)


def resolve_question_hits(hits: list[dict[str, Any]], *, main_id: str) -> list[dict[str, Any]]:
    references = {
        (str(hit.get("documentId") or ""), str((hit.get("sourceChunkIds") or [""])[0]))
        for hit in hits if hit.get("sourceChunkIds")
    }
    if not references:
        return []
    rows = get_db()["knowledge_document_chunks"].find({
        "main_id": main_id, "chunk_stage": "rag",
        "$or": [{"document_id": document_id, "chunk_id": chunk_id} for document_id, chunk_id in references],
    })
    chunks = {(str(row["document_id"]), str(row["chunk_id"])): row for row in rows}
    output = []
    for hit in hits:
        key = (str(hit.get("documentId") or ""), str((hit.get("sourceChunkIds") or [""])[0]))
        row = chunks.get(key)
        if row is None:
            continue
        output.append({
            **hit, "chunkId": key[1], "text": str(row.get("text") or ""),
            "contextualText": str(row.get("contextual_text") or row.get("text") or ""),
            "contentType": str(row.get("content_type") or "text"),
            "sourceChunkIds": list(row.get("source_chunk_ids") or []),
            "titlePath": list(row.get("title_path") or []), "pageNo": row.get("page_no"),
            "ordinal": int(row.get("ordinal") or 0),
        })
    return output
