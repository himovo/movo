"""The graph task list handles empty and failed-cleanup cursors."""

import pytest

from app.api.routes import knowledge_graph
from test_wiki_backfill_catalog import AsyncDatabase


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_empty_graph_task_list_returns_an_empty_array(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(knowledge_graph, "get_db", lambda: db)
    assert await knowledge_graph.list_graph_documents({"main_id": "tenant"}) == []


@pytest.mark.anyio
async def test_failed_cleanup_is_a_retryable_task_row(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(knowledge_graph, "get_db", lambda: db)
    db.raw.knowledge_documents.insert_many([
        {"_id": "active", "main_id": "tenant", "scope": "organization", "status": "indexed",
         "deleted_at": None, "name": "Current guide", "updated_at": 2},
        {"_id": "queued", "main_id": "tenant", "scope": "organization", "status": "indexed",
         "deleted_at": None, "graph_status": "queued", "name": "Queued guide", "updated_at": 3},
        {"_id": "running", "main_id": "tenant", "scope": "organization", "status": "indexed",
         "deleted_at": None, "graph_status": "running", "name": "Running guide", "updated_at": 4},
        {"_id": "deleted", "main_id": "tenant", "scope": "organization", "status": "indexed",
         "deleted_at": "now", "graph_cleanup_status": "failed", "name": "Old guide"},
        {"_id": "other", "main_id": "another", "scope": "organization", "status": "indexed",
         "deleted_at": "now", "graph_cleanup_status": "failed", "name": "Foreign guide"},
    ])
    rows = await knowledge_graph.list_graph_documents({"main_id": "tenant"})
    assert {(row["id"], row["status"]) for row in rows} == {
        ("queued", "queued"), ("running", "running"), ("deleted", "cleanup_failed")}


@pytest.mark.anyio
async def test_manual_enqueue_resubmits_stuck_queued_graph_job(monkeypatch):
    from app.services import graph_jobs

    db = AsyncDatabase()
    monkeypatch.setattr(graph_jobs, "get_db", lambda: db)
    submitted = []
    monkeypatch.setattr(graph_jobs, "_submit", lambda doc, cfg: submitted.append(doc["_id"]) or f"job-{len(submitted)}")
    document = {
        "_id": "doc-1", "main_id": "tenant", "scope": "organization", "status": "indexed",
        "deleted_at": None, "active_generation_id": "g1",
        "graph_status": "queued", "graph_target_generation_id": "g1", "graph_job_id": "old-job",
    }
    db.raw.knowledge_documents.insert_one(dict(document))
    config = {"graph": {"enabled": True, "autoGenerate": True}}

    assert await graph_jobs.enqueue_graph(document, config, automatic=True) == "old-job"
    assert submitted == []

    assert await graph_jobs.enqueue_graph(document, config, automatic=False) == "job-1"
    assert submitted == ["doc-1"]
    assert db.raw.knowledge_documents.find_one({"_id": "doc-1"})["graph_job_id"] == "job-1"
