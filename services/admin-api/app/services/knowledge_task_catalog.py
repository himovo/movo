"""Paginated document generation tasks for Wiki and knowledge graph."""

from typing import Any, Literal

from app.core.db import get_db


TaskKind = Literal["wiki", "graph"]
TASK_STATUSES = ["running", "queued", "failed", "ready"]


async def list_generation_tasks(main_id: str, kind: TaskKind, page: int, page_size: int) -> dict[str, Any]:
    collection = get_db().knowledge_documents
    base = {"main_id": main_id, "deleted_at": None,
            "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}]}
    selector = {**base, f"{kind}_status": {"$in": TASK_STATUSES}}
    total = await collection.count_documents(selector)
    running_count = await collection.count_documents({**base, f"{kind}_status": "running"})
    queued_count = await collection.count_documents({**base, f"{kind}_status": "queued"})
    failed_count = await collection.count_documents({**base, f"{kind}_status": "failed"})
    document_count = await collection.count_documents({**base, "status": "indexed"}) if kind == "wiki" else 0
    offset = (page - 1) * page_size
    projection = {
        "_id": 1, "name": 1, f"{kind}_status": 1, f"{kind}_stage": 1,
        f"{kind}_progress": 1, f"{kind}_error": 1, f"{kind}_updated_at": 1,
        f"{kind}_generation_id": 1, "active_generation_id": 1,
        "wiki_page_count": 1, "graph_node_count": 1, "graph_fact_count": 1,
    }
    completed_selector = {**base, f"{kind}_status": {"$in": ["ready", "failed"]}}
    newest_cursor = collection.find(completed_selector, {f"{kind}_updated_at": 1}) \
        .sort([(f"{kind}_updated_at", -1), ("_id", -1)]).limit(1)
    latest_completed_at = None
    async for doc in newest_cursor:
        latest_completed_at = doc.get(f"{kind}_updated_at")
    items = []
    group_counts = {"running": running_count, "queued": queued_count,
                    "failed": failed_count, "ready": total - running_count - queued_count - failed_count}
    for task_status in TASK_STATUSES:
        group_count = group_counts[task_status]
        if offset >= group_count:
            offset -= group_count
            continue
        remaining = page_size - len(items)
        if remaining <= 0:
            break
        cursor = collection.find({**base, f"{kind}_status": task_status}, projection) \
            .sort([(f"{kind}_updated_at", -1), ("_id", -1)]).skip(offset).limit(remaining)
        async for doc in cursor:
            item = {
                "id": str(doc["_id"]), "name": doc.get("name") or "",
                "status": task_status, "stage": doc.get(f"{kind}_stage") or "",
                "progress": int(doc.get(f"{kind}_progress") or 0),
                "error": doc.get(f"{kind}_error") or "",
                "updatedAt": doc.get(f"{kind}_updated_at"),
                "current": bool(task_status == "ready" and
                                str(doc.get(f"{kind}_generation_id") or "") == str(doc.get("active_generation_id") or "")),
            }
            if kind == "wiki":
                item["pageCount"] = int(doc.get("wiki_page_count") or 0)
            else:
                item["nodeCount"] = int(doc.get("graph_node_count") or 0)
                item["factCount"] = int(doc.get("graph_fact_count") or 0)
            items.append(item)
        offset = 0

    if kind == "graph":
        cleanup = {"main_id": main_id, "deleted_at": {"$ne": None},
                   "graph_cleanup_status": {"$in": ["pending", "failed"]},
                   "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}]}
        cleanup_count = await collection.count_documents(cleanup)
        page_offset = (page - 1) * page_size
        if len(items) < page_size and page_offset + len(items) >= total:
            cleanup_offset = max(0, page_offset - total)
            cleanup_cursor = collection.find(cleanup, {"_id": 1, "name": 1, "graph_cleanup_error": 1}) \
                .sort([("updated_at", -1), ("_id", -1)]).skip(cleanup_offset).limit(page_size - len(items))
            async for doc in cleanup_cursor:
                items.append({"id": str(doc["_id"]), "name": doc.get("name") or "",
                              "status": "cleanup_failed", "stage": "cleanup_failed", "progress": 0,
                              "error": doc.get("graph_cleanup_error") or "", "nodeCount": 0,
                              "factCount": 0, "current": False})
        total += cleanup_count

    return {"items": items, "total": total, "page": page, "pageSize": page_size,
            "activeCount": running_count + queued_count, "runningCount": running_count,
            "queuedCount": queued_count, "failedCount": failed_count,
            "documentCount": document_count, "latestCompletedAt": latest_completed_at}
