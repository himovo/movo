"""Paginated organization-document catalog for Wiki backfill."""

import re
from typing import Any

from fastapi import HTTPException

from app.core.db import get_db


async def list_candidates(main_id: str, *, query: str, directory_id: str,
                          page: int, page_size: int) -> dict[str, Any]:
    db = get_db()
    selector: dict[str, Any] = {
        "main_id": main_id,
        "status": "indexed",
        "deleted_at": None,
        "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}],
    }
    if query.strip():
        selector["name"] = re.compile(re.escape(query.strip()[:100]), re.I)
    if directory_id == "__unassigned__":
        selector["knowledge_base_id"] = {"$in": [None, ""]}
    elif directory_id:
        directory = await db.knowledge_directories.find_one({
            "_id": directory_id, "main_id": main_id, "deleted_at": None,
        }, {"_id": 1})
        if not directory:
            raise HTTPException(status_code=404, detail="Knowledge directory not found")
        descendant_ids = [str(item["_id"]) async for item in db.knowledge_directories.find({
            "main_id": main_id, "path_ids": directory_id, "deleted_at": None,
        }, {"_id": 1})]
        selector["knowledge_base_id"] = {"$in": [directory_id, *descendant_ids]}

    collection = db.knowledge_documents
    total = await collection.count_documents(selector)
    cursor = collection.find(selector, {
        "_id": 1, "name": 1, "knowledge_base_id": 1, "wiki_status": 1,
        "wiki_page_count": 1, "wiki_generation_id": 1, "active_generation_id": 1,
    }).sort([("updated_at", -1), ("_id", -1)]).skip((page - 1) * page_size).limit(page_size)
    items = [{
        "id": str(doc["_id"]),
        "name": doc.get("name", ""),
        "directoryId": str(doc.get("knowledge_base_id") or ""),
        "status": doc.get("wiki_status", "not_started"),
        "pageCount": int(doc.get("wiki_page_count") or 0),
        "current": bool(doc.get("wiki_status") == "ready" and
                        str(doc.get("wiki_generation_id") or "") == str(doc.get("active_generation_id") or "")),
    } async for doc in cursor]
    return {"items": items, "total": total, "page": page, "pageSize": page_size}
