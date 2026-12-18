"""Read-only, bounded page-link graph for an organization's Wiki."""

import re
from collections import defaultdict, deque
from typing import Any

from fastapi import HTTPException

from app.core.db import get_db
from app.services.usage_store import enrich_usage


GRAPH_LIMIT = 400
GRAPH_MAX_LIMIT = 800
GRAPH_TYPES = {"summary", "concept", "entity"}


def _document_ids(page: dict[str, Any]) -> set[str]:
    return {str(source.get("documentId")) for source in page.get("sources", [])
            if isinstance(source, dict) and source.get("documentId")}


async def graph_pages(main_id: str, *, mode: str = "overview", center: str = "",
                      kinds: list[str] | None = None, limit: int = GRAPH_LIMIT) -> dict[str, Any]:
    """Build a page graph from saved links and common source documents."""
    allowed = set(kinds or GRAPH_TYPES) & GRAPH_TYPES
    if not allowed:
        return {"nodes": [], "edges": [], "total": 0, "truncated": False}

    cursor = get_db().knowledge_wiki_pages.find(
        {"main_id": main_id, "status": "active", "kind": {"$in": list(GRAPH_TYPES)}},
        {"_id": 1, "title": 1, "kind": 1, "description": 1, "links": 1,
         "sources": 1, "updated_at": 1},
    )
    from app.product.knowledge_projection import wiki_pages
    pages = {str(page['_id']): page for page in await wiki_pages(main_id, [page async for page in cursor])}
    visible = {page_id: page for page_id, page in pages.items() if page.get("kind") in allowed}
    if mode == "focus" and center not in visible:
        raise HTTPException(status_code=404, detail="Wiki graph page not found")
    adjacency: dict[str, set[str]] = defaultdict(set)
    edges: dict[tuple[str, str], str] = {}

    def connect(source: str, target: str, kind: str) -> None:
        if source == target or source not in visible or target not in visible:
            return
        pair = (source, target)
        if pair not in edges or kind == "link":
            edges[pair] = kind
        adjacency[source].add(target)
        adjacency[target].add(source)

    for page_id, page in visible.items():
        for target in page.get("links") or []:
            connect(page_id, str(target), "link")

    summaries: dict[str, set[str]] = defaultdict(set)
    topics: dict[str, set[str]] = defaultdict(set)
    for page_id, page in visible.items():
        destination = summaries if page.get("kind") == "summary" else topics
        for document_id in _document_ids(page):
            destination[document_id].add(page_id)
    for document_id, summary_ids in summaries.items():
        for summary_id in summary_ids:
            for topic_id in topics.get(document_id, ()):
                if (summary_id, topic_id) not in edges and (topic_id, summary_id) not in edges:
                    connect(summary_id, topic_id, "source")

    size = min(max(limit, 1), GRAPH_MAX_LIMIT)
    if mode == "focus" and center in visible:
        selected: list[str] = []
        seen = {center}
        queue = deque([center])
        while queue and len(selected) < size:
            page_id = queue.popleft()
            selected.append(page_id)
            for neighbor in sorted(adjacency[page_id], key=lambda value: (-len(adjacency[value]), value)):
                if neighbor not in seen:
                    seen.add(neighbor)
                    queue.append(neighbor)
    else:
        selected = sorted(visible, key=lambda value: (-len(adjacency[value]),
                                                        str(visible[value].get("title") or "").casefold(), value))[:size]
    selected_set = set(selected)
    nodes = [{"id": page_id, "title": str(visible[page_id].get("title") or ""),
              "kind": visible[page_id].get("kind"),
              "description": str(visible[page_id].get("description") or ""),
              "linkCount": len(adjacency[page_id]),
              "sourceCount": len(_document_ids(visible[page_id]))}
             for page_id in selected]
    await enrich_usage(main_id, 'wiki', nodes, db=get_db())
    graph_edges = [{"source": source, "target": target, "kind": kind}
                   for (source, target), kind in edges.items()
                   if source in selected_set and target in selected_set]
    graph_edges.sort(key=lambda edge: (edge["source"], edge["target"], edge["kind"]))
    return {"nodes": nodes, "edges": graph_edges, "total": len(visible),
            "truncated": len(selected) < len(visible)}


async def search_graph_pages(main_id: str, query: str, limit: int = 20) -> list[dict[str, str]]:
    term = query.strip()[:100]
    if not term:
        return []
    pattern = re.compile(re.escape(term), re.I)
    cursor = get_db().knowledge_wiki_pages.find(
        {"main_id": main_id, "status": "active", "kind": {"$in": list(GRAPH_TYPES)},
         "$or": [{"title": pattern}, {"aliases": pattern}]},
        {"_id": 1, "title": 1, "kind": 1, "sources": 1},
    ).sort([("title", 1), ("_id", 1)]).limit(min(max(limit, 1), 50))
    from app.product.knowledge_projection import wiki_pages
    pages = await wiki_pages(main_id, [page async for page in cursor])
    return [{'id': str(page['_id']), 'title': str(page.get('title') or ''),
             'kind': str(page.get('kind') or '')} for page in pages]
