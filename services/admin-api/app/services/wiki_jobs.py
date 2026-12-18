"""Submit Wiki generation without changing RAG indexing outcomes."""

import json
import urllib.request
from datetime import datetime, timezone
from typing import Any

from app.core.config import settings
from app.core.db import get_db


def _submit(document: dict[str, Any], config: dict[str, Any]) -> str:
    base = str(settings.document_processing_base_url or "").rstrip("/")
    if not base:
        raise RuntimeError("Document processing URL is missing")
    payload = {"mainId": str(document.get("main_id") or "default"), "documentId": str(document["_id"]), "generationId": str(document.get("active_generation_id") or ""), "config": config}
    request = urllib.request.Request(
        f"{base}/api/jobs/wiki-generate", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {settings.document_processing_service_token}", "Content-Type": "application/json"}, method="POST",
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        result = json.load(response)
    return str(result.get("jobId") or "")


async def enqueue_wiki(document: dict[str, Any], config: dict[str, Any], *, automatic: bool) -> str:
    wiki = dict(config.get("wiki") or {})
    if not wiki.get("enabled") or (automatic and not wiki.get("autoGenerate", True)):
        return ""
    if document.get("scope") == "personal" or document.get("deleted_at") is not None or document.get("status") != "indexed":
        return ""
    await get_db()["knowledge_documents"].update_one(
        {"_id": document["_id"], "main_id": document["main_id"], "deleted_at": None},
        {"$set": {"wiki_status": "queued", "wiki_stage": "queued", "wiki_progress": 0, "wiki_job_id": "", "wiki_error": "", "wiki_updated_at": datetime.now(timezone.utc)}},
    )
    try:
        job_id = _submit(document, config)
    except Exception as exc:
        await get_db()["knowledge_documents"].update_one(
            {"_id": document["_id"], "main_id": document["main_id"], "deleted_at": None},
            {"$set": {"wiki_status": "failed", "wiki_stage": "failed", "wiki_error": str(exc)[:1200], "wiki_updated_at": datetime.now(timezone.utc)}},
        )
        raise
    await get_db()["knowledge_documents"].update_one(
        {"_id": document["_id"], "main_id": document["main_id"], "deleted_at": None},
        {"$set": {"wiki_job_id": job_id}},
    )
    return job_id


def enqueue_wiki_tree(main_id: str, config: dict[str, Any]) -> str:
    base = str(settings.document_processing_base_url or "").rstrip("/")
    if not base:
        raise RuntimeError("Document processing URL is missing")
    payload = {"mainId": main_id, "config": config}
    request = urllib.request.Request(
        f"{base}/api/jobs/wiki-tree-rebuild", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {settings.document_processing_service_token}",
                 "Content-Type": "application/json"}, method="POST",
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        result = json.load(response)
    return str(result.get("jobId") or "")
