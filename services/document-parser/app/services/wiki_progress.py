"""Persist coarse, truthful checkpoints for a Wiki generation job."""

from datetime import datetime, timezone

from app.core.db import get_db
from app.services.wiki_document import generation_filter


def report(main_id: str, document_id: str, generation_id: str, stage: str, progress: int) -> None:
    get_db().knowledge_documents.update_one(
        {"_id": document_id, "main_id": main_id, "deleted_at": None,
         "active_generation_id": generation_filter(generation_id), "wiki_status": "running"},
        {"$set": {"wiki_stage": stage, "wiki_progress": max(0, min(100, progress)),
                  "wiki_updated_at": datetime.now(timezone.utc)}},
    )
