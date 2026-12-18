"""Independent, retryable organization knowledge graph generation."""

from datetime import datetime, timezone

from app.core.db import get_db
from app.services.graph_extraction import EXTRACTION_VERSION, extract_graph
from app.services.graph_relation_catalog import upgrade_graph_settings
from app.services.graph_store import ensure_schema, graph_driver, prune_document, remove_document, replace_document, resolve_entities
from app.services.wiki_document import generation_filter, load_chunks
from app.services.model_request_error import retryable_generation_error
from app.services.generation_retention import protected_generations
from app.workers.celery_app import celery_app


def _status(main_id: str, document_id: str, active_generation_id: str, **fields) -> None:
    get_db().knowledge_documents.update_one(
        {"_id": document_id, "main_id": main_id, "active_generation_id": generation_filter(active_generation_id), "deleted_at": None},
        {"$set": {**{f"graph_{key}": value for key, value in fields.items()}, "graph_updated_at": datetime.now(timezone.utc)}},
    )


@celery_app.task(name="graph.generate", bind=True, max_retries=2)
def graph_generation_task(self, main_id: str, document_id: str, generation_id: str, config: dict) -> None:
    db = get_db()
    selector = {"_id": document_id, "main_id": main_id, "active_generation_id": generation_filter(generation_id),
                "deleted_at": None, "status": "indexed"}
    document = db.knowledge_documents.find_one(selector)
    if not document or document.get("scope") == "personal":
        return
    effective = db.knowledge_document_settings.find_one({"main_id": main_id, "kind": "knowledge"}) or {}
    if not (effective.get("config") or {}).get("graph", {}).get("enabled"):
        _status(main_id, document_id, generation_id, status="failed", stage="failed", error="Graph was disabled")
        return
    graph_config = upgrade_graph_settings(dict(config.get("graph") or {}))
    model_id = str(graph_config.get("modelInstanceId") or "")
    if not model_id:
        raise ValueError("Graph model is required")
    _status(main_id, document_id, generation_id, status="running", stage="extracting", progress=5, error="")
    try:
        chunks = load_chunks(main_id, document_id, generation_id)
        if not chunks:
            raise ValueError("Document has no graph extraction source chunks")
        entities, relations = extract_graph(
            main_id, model_id, chunks,
            lambda index, count: _status(main_id, document_id, generation_id,
                                         stage="extracting", progress=5 + int(65 * index / max(count, 1))),
            relation_types=graph_config["relationTypes"],
        )
        if not db.knowledge_documents.find_one(selector):
            return
        _status(main_id, document_id, generation_id, stage="resolving", progress=72)
        with graph_driver() as driver:
            ensure_schema(driver)
            resolve_entities(driver, main_id, model_id, document_id, entities)
            if not db.knowledge_documents.find_one(selector):
                return
            _status(main_id, document_id, generation_id, stage="publishing", progress=90)
            node_count, fact_count = replace_document(driver, main_id, document_id, generation_id, entities, relations)
            if db.knowledge_documents.find_one(selector) and not (protected_generations(main_id, document_id) - {generation_id}):
                prune_document(driver, main_id, document_id, generation_id)
        _status(main_id, document_id, generation_id, status="ready", stage="ready", progress=100,
                generation_id=generation_id, extraction_version=EXTRACTION_VERSION, node_count=node_count, fact_count=fact_count, error="")
    except Exception as exc:
        if self.request.retries < self.max_retries and retryable_generation_error(exc):
            _status(main_id, document_id, generation_id, status="queued", stage="retrying", progress=0, error=str(exc)[:1200])
            raise self.retry(exc=exc, countdown=30 * (self.request.retries + 1))
        _status(main_id, document_id, generation_id, status="failed", stage="failed", error=str(exc)[:1200])
        raise


@celery_app.task(name="graph.remove", bind=True, max_retries=3)
def graph_remove_task(self, main_id: str, document_id: str) -> None:
    try:
        with graph_driver() as driver:
            remove_document(driver, main_id, document_id)
        get_db().knowledge_documents.update_one(
            {"_id": document_id, "main_id": main_id},
            {"$set": {"graph_cleanup_status": "succeeded", "graph_cleanup_error": ""}},
        )
    except Exception as exc:
        if self.request.retries < self.max_retries:
            raise self.retry(exc=exc, countdown=30 * (self.request.retries + 1))
        get_db().knowledge_documents.update_one(
            {"_id": document_id, "main_id": main_id},
            {"$set": {"graph_cleanup_status": "failed", "graph_cleanup_error": str(exc)[:1200]}},
        )
        raise
