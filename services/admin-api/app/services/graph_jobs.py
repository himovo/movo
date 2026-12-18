"""Submit graph jobs without changing document indexing outcomes."""

import json
import urllib.request
from datetime import datetime, timezone
from typing import Any

from app.core.config import settings
from app.core.db import get_db


def _submit(document: dict[str, Any], config: dict[str, Any]) -> str:
    base = str(settings.document_processing_base_url or "").rstrip("/")
    payload = {"mainId": str(document.get("main_id") or "default"), "documentId": str(document["_id"]),
               "generationId": str(document.get("active_generation_id") or ""), "config": config}
    request = urllib.request.Request(
        f"{base}/api/jobs/graph-generate", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {settings.document_processing_service_token}",
                 "Content-Type": "application/json"}, method="POST",
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        return str(json.load(response).get("jobId") or "")


async def enqueue_graph(document: dict[str, Any], config: dict[str, Any], *, automatic: bool) -> str:
    graph = dict(config.get("graph") or {})
    if not graph.get("enabled") or (automatic and not graph.get("autoGenerate", True)):
        return ""
    if document.get("scope") == "personal" or document.get("deleted_at") is not None or document.get("status") != "indexed":
        return ""
    selector = {"_id": document["_id"], "main_id": document["main_id"], "deleted_at": None}
    current = await get_db().knowledge_documents.find_one(selector, {
        "graph_status": 1, "graph_generation_id": 1, "graph_target_generation_id": 1, "graph_job_id": 1,
    })
    if not current:
        return ""
    if automatic and current.get("graph_status") in {"queued", "running"} and str(current.get("graph_target_generation_id") or "") == str(document.get("active_generation_id") or ""):
        return str(current.get("graph_job_id") or "")
    if automatic and current.get("graph_status") == "ready" and str(current.get("graph_generation_id") or "") == str(document.get("active_generation_id") or ""):
        return str(current.get("graph_job_id") or "")
    await get_db().knowledge_documents.update_one(selector, {"$set": {
        "graph_status": "queued", "graph_stage": "queued", "graph_progress": 0,
        "graph_error": "", "graph_target_generation_id": str(document.get("active_generation_id") or ""),
        "graph_updated_at": datetime.now(timezone.utc),
    }})
    try:
        job_id = _submit(document, config)
    except Exception as exc:
        await get_db().knowledge_documents.update_one(selector, {"$set": {
            "graph_status": "failed", "graph_stage": "failed", "graph_error": str(exc)[:1200],
            "graph_updated_at": datetime.now(timezone.utc),
        }})
        raise
    await get_db().knowledge_documents.update_one(selector, {"$set": {"graph_job_id": job_id}})
    return job_id


def enqueue_graph_removal(main_id: str, document_id: str) -> str:
    base = str(settings.document_processing_base_url or "").rstrip("/")
    request = urllib.request.Request(
        f"{base}/api/jobs/graph-remove",
        data=json.dumps({"mainId": main_id, "documentId": document_id}).encode(),
        headers={"Authorization": f"Bearer {settings.document_processing_service_token}",
                 "Content-Type": "application/json"}, method="POST",
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        return str(json.load(response).get("jobId") or "")
