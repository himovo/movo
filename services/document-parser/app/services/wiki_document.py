"""Restore complete document text and maintain source positions."""

import re
from typing import Any

from app.core.db import get_db


def resolve_language(chunks: list[dict[str, Any]], requested: str) -> str:
    if requested != "auto":
        return requested
    text = " ".join(str(chunk.get("text") or "") for chunk in chunks)
    kana = len(re.findall(r"[\u3040-\u30ff]", text))
    hangul = len(re.findall(r"[\uac00-\ud7af]", text))
    han = len(re.findall(r"[\u3400-\u9fff]", text))
    latin_words = len(re.findall(r"[A-Za-z]{2,}", text))
    if kana >= 20 and kana >= han // 4:
        return "ja"
    if hangul >= 20 and hangul >= han:
        return "ko"
    if han >= 20 and han >= latin_words // 2:
        return "zh"
    return "en"


def generation_filter(generation_id: str) -> Any:
    return generation_id if generation_id else {"$in": ["", None]}


def load_chunks(main_id: str, document_id: str, generation_id: str) -> list[dict[str, Any]]:
    query: dict[str, Any] = {"main_id": main_id, "document_id": document_id, "chunk_stage": "raw", "deleted_at": None}
    query["generation_id"] = generation_filter(generation_id)
    chunks = list(get_db()["knowledge_document_chunks"].find(query).sort("ordinal", 1))
    if not chunks:
        query["chunk_stage"] = "rag"
        chunks = list(get_db()["knowledge_document_chunks"].find(query).sort("ordinal", 1))
    return chunks


def ordered_segments(chunks: list[dict[str, Any]], *, max_chars: int = 22000) -> list[list[dict[str, str]]]:
    """Every chunk is visited; overlap removal affects model text only."""
    segments: list[list[dict[str, str]]] = []
    current: list[dict[str, str]] = []
    size = 0
    previous = ""
    for chunk in chunks:
        text = str(chunk.get("text") or "").strip()
        if not text:
            continue
        overlap = 0
        for length in range(min(len(previous), len(text), 1000), 39, -1):
            if previous.endswith(text[:length]):
                overlap = length
                break
        restored = text[overlap:].strip() or text
        chunk_id = str(chunk.get("chunk_id") or chunk.get("_id") or "")
        if size + len(restored) > max_chars and current:
            segments.append(current)
            current, size = [], 0
        for start in range(0, len(restored), max_chars):
            part = restored[start:start + max_chars]
            if size + len(part) > max_chars and current:
                segments.append(current)
                current, size = [], 0
            current.append({"id": chunk_id, "text": part})
            size += len(part)
        previous = text
    if current:
        segments.append(current)
    return segments
