"""Expand authorized child hits with their stored parent passages."""

from __future__ import annotations

from typing import Any

from app.core.db import get_db


def expand_parent_context(items: list[dict[str, Any]], *, main_id: str, max_chars: int = 7000, total_chars: int = 24000) -> list[dict[str, Any]]:
    child_ids = [str(item.get("chunkId") or "") for item in items]
    child_rows = get_db()["knowledge_document_chunks"].find({
        "main_id": main_id, "chunk_stage": "rag", "chunk_id": {"$in": child_ids},
    }, {"document_id": 1, "chunk_id": 1, "parent_chunk_id": 1})
    child_parents = {
        (str(row.get("document_id") or ""), str(row.get("chunk_id") or "")):
        str(row.get("parent_chunk_id") or "") for row in child_rows
    }
    keys = {
        (str(item.get("documentId") or ""), child_parents.get((
            str(item.get("documentId") or ""), str(item.get("chunkId") or "")), ""))
        for item in items
    }
    if not keys:
        return items
    clauses = [
        {"document_id": document_id, "chunk_id": parent_id}
        for document_id, parent_id in keys if document_id and parent_id
    ]
    if not clauses:
        return items
    rows = get_db()["knowledge_document_chunks"].find({
        "main_id": main_id, "chunk_stage": "parent", "$or": clauses,
    })
    parents = {
        (str(row.get("document_id") or ""), str(row.get("chunk_id") or "")): row
        for row in rows
    }
    output = []
    remaining = max(0, total_chars)
    for item in items:
        if remaining <= 0:
            break
        result = dict(item)
        parent_id = child_parents.get((str(item.get("documentId") or ""), str(item.get("chunkId") or "")), "")
        parent = parents.get((str(item.get("documentId") or ""), parent_id))
        original = str(item.get("contextualText") or item.get("text") or "")
        if parent:
            passage = str(parent.get("contextual_text") or parent.get("text") or "")
            budget = min(max_chars, remaining)
            if budget:
                if len(passage) > budget:
                    anchor = passage.find(str(item.get("text") or ""))
                    start = max(0, anchor - budget // 4) if anchor >= 0 else 0
                    passage = passage[start:start + budget]
                result["contextualText"] = passage
                result["sourceChunkIds"] = list(parent.get("source_chunk_ids") or item.get("sourceChunkIds") or [])
                remaining -= len(passage)
        elif remaining:
            result["contextualText"] = original[:remaining]
            remaining -= len(result["contextualText"])
        output.append(result)
    return output
