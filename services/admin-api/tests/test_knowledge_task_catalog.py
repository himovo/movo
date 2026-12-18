"""Generation task pagination preserves tenant boundaries and global counters."""

import pytest

from app.services import knowledge_task_catalog
from app.api.routes import knowledge_wiki
from test_wiki_backfill_catalog import AsyncDatabase


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_wiki_tasks_paginate_without_losing_active_counts(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(knowledge_task_catalog, "get_db", lambda: db)
    db.raw.knowledge_documents.insert_many([
        {"_id": "a", "main_id": "tenant", "scope": "organization", "status": "indexed", "deleted_at": None,
         "wiki_status": "ready", "wiki_updated_at": 1},
        {"_id": "b", "main_id": "tenant", "scope": "organization", "status": "indexed", "deleted_at": None,
         "wiki_status": "queued", "wiki_updated_at": 2},
        {"_id": "c", "main_id": "tenant", "scope": "organization", "status": "indexed", "deleted_at": None,
         "wiki_status": "running", "wiki_updated_at": 3},
        {"_id": "d", "main_id": "tenant", "scope": "organization", "status": "indexed", "deleted_at": None},
        {"_id": "personal", "main_id": "tenant", "scope": "personal", "status": "indexed", "deleted_at": None,
         "wiki_status": "running", "wiki_updated_at": 4},
        {"_id": "foreign", "main_id": "foreign", "scope": "organization", "status": "indexed", "deleted_at": None,
         "wiki_status": "running", "wiki_updated_at": 5},
    ])
    first = await knowledge_task_catalog.list_generation_tasks("tenant", "wiki", 1, 2)
    second = await knowledge_task_catalog.list_generation_tasks("tenant", "wiki", 2, 2)
    assert [item["id"] for item in first["items"]] == ["c", "b"]
    assert [item["id"] for item in second["items"]] == ["a"]
    assert first["total"] == second["total"] == 3
    assert first["activeCount"] == second["activeCount"] == 2
    assert first["documentCount"] == 4
    assert first["latestCompletedAt"] == 1


@pytest.mark.anyio
async def test_graph_cleanup_uses_remaining_page_space(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(knowledge_task_catalog, "get_db", lambda: db)
    db.raw.knowledge_documents.insert_many([
        {"_id": "a", "main_id": "tenant", "scope": "organization", "deleted_at": None,
         "graph_status": "running", "graph_updated_at": 2},
        {"_id": "b", "main_id": "tenant", "scope": "organization", "deleted_at": None,
         "graph_status": "ready", "graph_updated_at": 1},
        {"_id": "c", "main_id": "tenant", "scope": "organization", "deleted_at": "now",
         "graph_cleanup_status": "failed", "updated_at": 2},
        {"_id": "d", "main_id": "tenant", "scope": "organization", "deleted_at": "now",
         "graph_cleanup_status": "pending", "updated_at": 1},
    ])
    first = await knowledge_task_catalog.list_generation_tasks("tenant", "graph", 1, 3)
    second = await knowledge_task_catalog.list_generation_tasks("tenant", "graph", 2, 3)
    assert [item["id"] for item in first["items"]] == ["a", "b", "c"]
    assert [item["id"] for item in second["items"]] == ["d"]
    assert first["total"] == second["total"] == 4
    assert first["activeCount"] == second["activeCount"] == 1


@pytest.mark.anyio
async def test_wiki_page_resolves_source_names_without_loading_all_documents(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(knowledge_wiki, "get_db", lambda: db)
    monkeypatch.setattr("app.services.usage_store.get_db", lambda: db)
    db.raw.knowledge_wiki_pages.insert_one({
        "_id": "page", "main_id": "tenant", "status": "active", "title": "Policy",
        "aliases": [], "links": [], "sources": [{"documentId": "source"}, {"documentId": "foreign"}],
    })
    db.raw.knowledge_documents.insert_many([
        {"_id": "source", "main_id": "tenant", "name": "Source policy"},
        {"_id": "foreign", "main_id": "other", "name": "Foreign policy"},
    ])
    page = await knowledge_wiki.get_page("page", {"main_id": "tenant"})
    assert page["documentNames"] == {"source": "Source policy"}
