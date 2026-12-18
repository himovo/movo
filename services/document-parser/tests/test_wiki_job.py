import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

mongomock = pytest.importorskip("mongomock")

from app.api.routes.wiki_generation import router
from app.core import db as db_module
from app.core.security import verify_service_token
from app.tasks import wiki_generation
from app.services import wiki_progress
from app.services import wiki_tree_job_status


def test_job_endpoint_queues_wiki_task(monkeypatch) -> None:
    calls = []
    monkeypatch.setattr(wiki_generation.wiki_generation_task, "apply_async", lambda **kwargs: calls.append(kwargs))
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[verify_service_token] = lambda: None
    response = TestClient(app).post("/jobs/wiki-generate", json={"mainId": "tenant", "documentId": "document", "generationId": "g1", "config": {"wiki": {"enabled": True}}})
    assert response.status_code == 202
    assert calls and calls[0]["args"][:3] == ["tenant", "document", "g1"]


def test_worker_keeps_rag_document_indexed_when_wiki_fails(monkeypatch) -> None:
    db = mongomock.MongoClient().wiki_job
    monkeypatch.setattr(db_module, "_db", db)
    db.knowledge_documents.insert_one({"_id": "document", "main_id": "tenant", "scope": "organization", "status": "indexed", "active_generation_id": "g1", "deleted_at": None})
    db.knowledge_document_settings.insert_one({"main_id": "tenant", "kind": "knowledge", "config": {"wiki": {"enabled": True}}})
    monkeypatch.setattr(wiki_generation, "generate_wiki", lambda *_args: (_ for _ in ()).throw(RuntimeError("model unavailable")))
    task = wiki_generation.wiki_generation_task
    original_retries = task.max_retries
    task.max_retries = 0
    try:
        with pytest.raises(RuntimeError, match="model unavailable"):
            task.apply(args=["tenant", "document", "g1", {"wiki": {"enabled": True}}], throw=True)
    finally:
        task.max_retries = original_retries
    document = db.knowledge_documents.find_one({"_id": "document"})
    assert document["status"] == "indexed"
    assert document["wiki_status"] == "failed"


def test_payment_failure_finishes_without_waiting_for_retries(monkeypatch) -> None:
    from app.services.model_request_error import ModelRequestError
    db = mongomock.MongoClient().wiki_payment_failure
    monkeypatch.setattr(db_module, '_db', db)
    db.knowledge_documents.insert_one({'_id': 'document', 'main_id': 'tenant', 'scope': 'organization',
                                      'status': 'indexed', 'active_generation_id': 'g1', 'deleted_at': None})
    db.knowledge_document_settings.insert_one({'main_id': 'tenant', 'kind': 'knowledge', 'config': {'wiki': {'enabled': True}}})
    monkeypatch.setattr(wiki_generation, 'generate_wiki', lambda *_args: (_ for _ in ()).throw(ModelRequestError(402)))
    with pytest.raises(ModelRequestError):
        wiki_generation.wiki_generation_task.apply(args=['tenant', 'document', 'g1', {'wiki': {'enabled': True}}], throw=True)
    document = db.knowledge_documents.find_one({'_id': 'document'})
    assert document['wiki_status'] == 'failed'
    assert document['status'] == 'indexed'
    assert 'HTTP 402' in document['wiki_error']


def test_progress_updates_only_active_generation(monkeypatch) -> None:
    db = mongomock.MongoClient().wiki_progress
    monkeypatch.setattr(db_module, "_db", db)
    db.knowledge_documents.insert_one({"_id": "document", "main_id": "tenant", "deleted_at": None,
                                        "active_generation_id": "g2", "wiki_status": "running"})
    wiki_progress.report("tenant", "document", "g1", "writing", 80)
    assert "wiki_progress" not in db.knowledge_documents.find_one({"_id": "document"})
    wiki_progress.report("tenant", "document", "g2", "extracting", 27)
    document = db.knowledge_documents.find_one({"_id": "document"})
    assert document["wiki_stage"] == "extracting" and document["wiki_progress"] == 27


def test_progress_updates_legacy_document_without_active_generation_id(monkeypatch) -> None:
    db = mongomock.MongoClient().wiki_progress_legacy
    monkeypatch.setattr(db_module, "_db", db)
    db.knowledge_documents.insert_one({"_id": "legacy", "main_id": "tenant", "deleted_at": None, "wiki_status": "running"})
    db.knowledge_documents.insert_one({"_id": "modern", "main_id": "tenant", "deleted_at": None,
                                        "active_generation_id": "g2", "wiki_status": "running"})
    wiki_progress.report("tenant", "legacy", "g1", "writing", 80)
    assert "wiki_progress" not in db.knowledge_documents.find_one({"_id": "legacy"})
    wiki_progress.report("tenant", "legacy", "", "writing", 60)
    assert db.knowledge_documents.find_one({"_id": "legacy"})["wiki_progress"] == 60
    wiki_progress.report("tenant", "modern", "", "writing", 60)
    assert "wiki_progress" not in db.knowledge_documents.find_one({"_id": "modern"})


def test_tree_job_status_survives_late_queue_record(monkeypatch) -> None:
    db = mongomock.MongoClient().wiki_tree_job
    monkeypatch.setattr(db_module, "_db", db)
    wiki_tree_job_status.set_status("tenant", "job-1", "running", "placing")
    db.knowledge_wiki_tree_jobs.update_one(
        {"_id": "job-1", "main_id": "tenant"},
        {"$setOnInsert": {"status": "queued", "stage": "queued"}}, upsert=True,
    )
    job = db.knowledge_wiki_tree_jobs.find_one({"_id": "job-1"})
    assert job["status"] == "running" and job["stage"] == "placing"
    wiki_tree_job_status.set_status("tenant", "job-1", "ready", "ready")
    assert db.knowledge_wiki_tree_jobs.find_one({"_id": "job-1"})["status"] == "ready"
