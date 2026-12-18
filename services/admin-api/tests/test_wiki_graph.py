"""Wiki graph edges come from active page links and shared evidence."""

import pytest
from fastapi import HTTPException

from app.services import wiki_graph
from test_wiki_backfill_catalog import AsyncDatabase


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_graph_edges_scope_and_focus(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(wiki_graph, "get_db", lambda: db)
    db.raw.knowledge_wiki_pages.insert_many([
        {"_id": "summary", "main_id": "tenant", "status": "active", "kind": "summary",
         "title": "Expense guide", "links": [], "sources": [{"documentId": "doc-a"}]},
        {"_id": "invoice", "main_id": "tenant", "status": "active", "kind": "concept",
         "title": "Invoice", "links": ["policy", "gone"], "sources": [{"documentId": "doc-a"}]},
        {"_id": "policy", "main_id": "tenant", "status": "active", "kind": "entity",
         "title": "Expense policy", "links": [], "sources": [{"documentId": "doc-b"}]},
        {"_id": "gone", "main_id": "tenant", "status": "orphaned", "kind": "concept",
         "title": "Gone", "links": [], "sources": [{"documentId": "doc-a"}]},
        {"_id": "other", "main_id": "other", "status": "active", "kind": "concept",
         "title": "Other tenant", "links": ["invoice"], "sources": [{"documentId": "doc-a"}]},
    ])
    result = await wiki_graph.graph_pages("tenant")
    assert result["total"] == 3
    assert {node["id"] for node in result["nodes"]} == {"summary", "invoice", "policy"}
    assert {(edge["source"], edge["target"], edge["kind"]) for edge in result["edges"]} == {
        ("summary", "invoice", "source"), ("invoice", "policy", "link")}
    focused = await wiki_graph.graph_pages("tenant", mode="focus", center="summary", limit=2)
    assert {node["id"] for node in focused["nodes"]} == {"summary", "invoice"}
    assert focused["truncated"] is True
    with pytest.raises(HTTPException) as error:
        await wiki_graph.graph_pages("tenant", mode="focus", center="other")
    assert error.value.status_code == 404
    matches = await wiki_graph.search_graph_pages("tenant", "Invoice")
    assert [match["id"] for match in matches] == ["invoice"]


@pytest.mark.anyio
async def test_graph_filters_and_literal_search(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(wiki_graph, "get_db", lambda: db)
    db.raw.knowledge_wiki_pages.insert_many([
        {"_id": "a", "main_id": "tenant", "status": "active", "kind": "concept",
         "title": "A.B", "aliases": ["Dot topic"], "links": ["b"]},
        {"_id": "b", "main_id": "tenant", "status": "active", "kind": "entity",
         "title": "Another", "links": []},
    ])
    result = await wiki_graph.graph_pages("tenant", kinds=["concept"])
    assert [node["id"] for node in result["nodes"]] == ["a"]
    assert result["edges"] == []
    assert [item["id"] for item in await wiki_graph.search_graph_pages("tenant", "A.B")] == ["a"]
    assert await wiki_graph.search_graph_pages("tenant", "A?B") == []
