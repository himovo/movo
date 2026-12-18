"""Per-admin Wiki tree discovery and reading state."""

from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException

from app.core.db import get_db

BASELINES = "knowledge_wiki_read_baselines"
RECEIPTS = "knowledge_wiki_read_receipts"


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def user_key(user: dict[str, Any]) -> str:
    value = user.get("_id") or user.get("id") or user.get("username")
    if not value:
        raise HTTPException(status_code=401, detail="Admin identity is missing")
    return str(value)


async def ensure_indexes() -> None:
    db = get_db()
    await db[RECEIPTS].create_index([("main_id", 1), ("user_id", 1), ("node_id", 1)], unique=True)


async def with_read_state(main_id: str, user_id: str, nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    db = get_db()
    now = datetime.now(timezone.utc)
    node_ids = [node["id"] for node in nodes]
    created = {str(item["_id"]): item.get("created_at") async for item in db.knowledge_wiki_nodes.find(
        {"main_id": main_id, "_id": {"$in": node_ids}}, {"_id": 1, "created_at": 1}
    )} if nodes else {}
    baseline_id = f"{main_id}:{user_id}"
    boundary = now.replace(microsecond=now.microsecond // 1000 * 1000)
    initial_ids = [node_id for node_id, at in created.items() if at and _utc(at) >= boundary]
    await db[BASELINES].update_one(
        {"_id": baseline_id},
        {"$setOnInsert": {"main_id": main_id, "user_id": user_id, "at": now,
                          "initial_ids": initial_ids}},
        upsert=True,
    )
    baseline = await db[BASELINES].find_one({"_id": baseline_id})
    if not nodes:
        return nodes
    read_ids = {str(item["node_id"]) async for item in db[RECEIPTS].find(
        {"main_id": main_id, "user_id": user_id, "node_id": {"$in": node_ids}}, {"node_id": 1}
    )}
    start = _utc(baseline.get("at")) if baseline and baseline.get("at") else now
    initial = set(baseline.get("initial_ids") or []) if baseline else set()
    read_through = _utc(baseline["read_through_at"]) if baseline and baseline.get("read_through_at") else None
    read_boundary = set(baseline.get("read_through_boundary_ids") or []) if baseline else set()
    return [{**node, "unread": bool(created.get(node["id"]) and _utc(created[node["id"]]) >= start
                                    and node["id"] not in initial
                                    and (read_through is None or _utc(created[node["id"]]) > read_through
                                         or (_utc(created[node["id"]]) == read_through and node["id"] not in read_boundary))
                                    and node["id"] not in read_ids)} for node in nodes]


async def mark_read(main_id: str, user_id: str, node_id: str) -> None:
    db = get_db()
    node = await db.knowledge_wiki_nodes.find_one({"_id": node_id, "main_id": main_id, "status": "active"}, {"_id": 1})
    if not node:
        raise HTTPException(status_code=404, detail="Wiki node not found")
    await db[RECEIPTS].update_one(
        {"main_id": main_id, "user_id": user_id, "node_id": node_id},
        {"$setOnInsert": {"read_at": datetime.now(timezone.utc)}},
        upsert=True,
    )


async def mark_all_read(main_id: str, user_id: str) -> None:
    db = get_db()
    now = datetime.now(timezone.utc)
    boundary = now.replace(microsecond=now.microsecond // 1000 * 1000)
    boundary_ids = [str(node["_id"]) async for node in db.knowledge_wiki_nodes.find(
        {"main_id": main_id, "status": "active", "created_at": {"$gte": boundary}}, {"_id": 1}
    )]
    await db[BASELINES].update_one(
        {"_id": f"{main_id}:{user_id}"},
        {"$set": {"read_through_at": now, "read_through_boundary_ids": boundary_ids},
         "$setOnInsert": {"main_id": main_id, "user_id": user_id, "at": now, "initial_ids": []}},
        upsert=True,
    )
