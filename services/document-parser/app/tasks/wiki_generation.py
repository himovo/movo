"""Retryable Wiki extraction task independent of RAG indexing."""

from datetime import datetime, timezone

from app.core.db import get_db
from app.services.wiki_pipeline import generate_wiki
from app.services.wiki_links import rebuild_links
from app.services.wiki_tree import plan_tree, reconcile_tree
from app.services.wiki_tree_job_status import set_status as set_tree_job_status
from app.services.model_request_error import retryable_generation_error
from app.workers.celery_app import celery_app


@celery_app.task(name="wiki.generate", bind=True, max_retries=2)
def wiki_generation_task(self, main_id: str, document_id: str, generation_id: str, config: dict) -> None:
    db = get_db()
    document = db["knowledge_documents"].find_one({"_id": document_id, "main_id": main_id, "deleted_at": None})
    if not document or document.get("scope") == "personal" or str(document.get("active_generation_id") or "") != generation_id:
        return
    effective = db["knowledge_document_settings"].find_one({"main_id": main_id, "kind": "knowledge"}) or {}
    if not (effective.get("config") or {}).get("wiki", {}).get("enabled"):
        return
    db["knowledge_documents"].update_one({"_id": document_id, "main_id": main_id}, {"$set": {"wiki_status": "running", "wiki_stage": "reading", "wiki_progress": 3, "wiki_error": "", "wiki_updated_at": datetime.now(timezone.utc)}})
    try:
        count = generate_wiki(main_id, document_id, generation_id, config)
        db["knowledge_documents"].update_one({"_id": document_id, "main_id": main_id}, {"$set": {"wiki_page_count": count}})
    except Exception as exc:
        if self.request.retries < self.max_retries and retryable_generation_error(exc):
            db["knowledge_documents"].update_one({"_id": document_id, "main_id": main_id}, {"$set": {"wiki_status": "queued", "wiki_stage": "retrying", "wiki_progress": 0, "wiki_error": str(exc)[:1200], "wiki_updated_at": datetime.now(timezone.utc)}})
            raise self.retry(exc=exc, countdown=30 * (self.request.retries + 1))
        db["knowledge_documents"].update_one({"_id": document_id, "main_id": main_id}, {"$set": {"wiki_status": "failed", "wiki_stage": "failed", "wiki_error": str(exc)[:1200], "wiki_updated_at": datetime.now(timezone.utc)}})
        raise


@celery_app.task(name="wiki.rebuild_tree", bind=True, max_retries=2)
def wiki_tree_rebuild_task(self, main_id: str, config: dict) -> None:
    db = get_db()
    effective = db["knowledge_document_settings"].find_one({"main_id": main_id, "kind": "knowledge"}) or {}
    if not (effective.get("config") or {}).get("wiki", {}).get("enabled"):
        set_tree_job_status(main_id, self.request.id, "failed", "failed", "Wiki was disabled")
        return
    wiki = dict(config.get("wiki") or {})
    model_id = str(wiki.get("modelInstanceId") or "")
    if not model_id:
        set_tree_job_status(main_id, self.request.id, "failed", "failed", "Wiki model is required")
        raise ValueError("Wiki model is required for tree planning")
    try:
        set_tree_job_status(main_id, self.request.id, "running", "reconciling")
        reconcile_tree(main_id)
        pages = list(db.knowledge_wiki_pages.find({"main_id": main_id, "status": "active", "kind": {"$in": ["entity", "concept"]}}, {"_id": 1}))
        set_tree_job_status(main_id, self.request.id, "running", "placing")
        plan_tree(main_id, model_id, [str(page["_id"]) for page in pages], str(wiki.get("language") or "auto"), strict=True)
        set_tree_job_status(main_id, self.request.id, "running", "linking")
        rebuild_links(main_id)
        set_tree_job_status(main_id, self.request.id, "ready", "ready")
    except Exception as exc:
        if self.request.retries < self.max_retries and retryable_generation_error(exc):
            set_tree_job_status(main_id, self.request.id, "queued", "retrying", str(exc)[:1200])
            raise self.retry(exc=exc, countdown=30 * (self.request.retries + 1))
        set_tree_job_status(main_id, self.request.id, "failed", "failed", str(exc)[:1200])
        raise
