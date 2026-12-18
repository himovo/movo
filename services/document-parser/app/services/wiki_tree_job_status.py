"""Persist the visible state of a Wiki tree maintenance job."""

from datetime import datetime, timezone

from app.core.db import get_db


def set_status(main_id: str, job_id: str | None, status: str, stage: str, error: str = "") -> None:
    if not job_id:
        return
    now = datetime.now(timezone.utc)
    get_db().knowledge_wiki_tree_jobs.update_one(
        {"_id": job_id, "main_id": main_id},
        {"$set": {"status": status, "stage": stage, "error": error, "updated_at": now},
         "$setOnInsert": {"created_at": now}},
        upsert=True,
    )
