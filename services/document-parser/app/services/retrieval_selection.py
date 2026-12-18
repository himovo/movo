"""Select bounded retrieval results after relevance scoring is complete."""

from __future__ import annotations

from typing import Any


def distinct_chunks(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Remove duplicate vector hits without discarding a document's other clauses."""
    seen: set[tuple[str, str]] = set()
    output: list[dict[str, Any]] = []
    for item in items:
        key = (str(item.get("documentId") or ""), str(item.get("chunkId") or ""))
        if key in seen:
            continue
        seen.add(key)
        output.append(item)
    return output


def fuse_candidate_sources(
    semantic: list[dict[str, Any]], lexical: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Merge incomparable search scores using ranks, preserving both sources."""
    items: dict[tuple[str, str], dict[str, Any]] = {}
    scores: dict[tuple[str, str], float] = {}
    for source in (semantic, lexical):
        for rank, item in enumerate(distinct_chunks(source), start=1):
            key = (str(item.get("documentId") or ""), str(item.get("chunkId") or ""))
            if key not in items:
                items[key] = dict(item)
            if source is lexical:
                items[key]["matchType"] = "exact_identifier"
            scores[key] = scores.get(key, 0.0) + 1.0 / (60 + rank)
    return [
        {**items[key], "fusionScore": scores[key]}
        for key in sorted(items, key=lambda key: scores[key], reverse=True)
    ]


def fuse_ranked_sources(
    sources: dict[str, list[dict[str, Any]]], *,
    weights: dict[str, float] | None = None, rrf_k: int = 60,
) -> list[dict[str, Any]]:
    """Fuse independent recall lists by original chunk identity."""
    source_weights = weights or {}
    records: dict[tuple[str, str], dict[str, Any]] = {}
    scores: dict[tuple[str, str], float] = {}
    matched_by: dict[tuple[str, str], list[str]] = {}
    for source_name, candidates in sources.items():
        weight = max(0.0, float(source_weights.get(source_name, 1.0)))
        if weight == 0:
            continue
        for rank, candidate in enumerate(distinct_chunks(candidates), start=1):
            key = (str(candidate.get("documentId") or ""), str(candidate.get("chunkId") or ""))
            if not all(key):
                continue
            records.setdefault(key, dict(candidate))
            scores[key] = scores.get(key, 0.0) + weight / (max(1, rrf_k) + rank)
            matched_by.setdefault(key, []).append(source_name)
    return [
        {**records[key], "fusionScore": scores[key], "matchedBy": matched_by[key]}
        for key in sorted(records, key=lambda item: scores[item], reverse=True)
    ]


def select_final_chunks(items: list[dict[str, Any]], *, top_n: int) -> list[dict[str, Any]]:
    """Bound the model context only after all retrieval sources are ranked."""
    return distinct_chunks(items)[:top_n]
