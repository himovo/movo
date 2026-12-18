"""Administrative Wiki tree operations and legacy page placement."""

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from fastapi import HTTPException

from app.core.db import get_db

NODES = "knowledge_wiki_nodes"
REVISIONS = "knowledge_wiki_node_revisions"


async def ensure_indexes() -> None:
    db = get_db()
    await db[NODES].create_index([("main_id", 1), ("parent_id", 1), ("status", 1), ("sort_order", 1)])
    await db[NODES].create_index([("main_id", 1), ("page_id", 1)], unique=True,
                                  partialFilterExpression={"status": "active", "page_id": {"$type": "string"}})
    await db[REVISIONS].create_index([("main_id", 1), ("node_id", 1), ("at", -1)])
    await db.knowledge_wiki_tree_jobs.create_index([("main_id", 1), ("created_at", -1)])
    await db.knowledge_wiki_tree_jobs.create_index("created_at", expireAfterSeconds=60 * 60 * 24 * 30)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def ensure_legacy_nodes(main_id: str) -> None:
    db = get_db()
    cursor = db.knowledge_wiki_pages.find({"main_id": main_id, "status": "active", "kind": {"$in": ["entity", "concept"]}}, {"_id": 1, "title": 1})
    async for page in cursor:
        if await db[NODES].find_one({"main_id": main_id, "page_id": page["_id"], "status": "active"}):
            continue
        await db[NODES].update_one(
            {"main_id": main_id, "page_id": page["_id"], "status": "active"},
            {"$setOnInsert": {"_id": uuid4().hex, "main_id": main_id, "parent_id": None,
                              "page_id": page["_id"], "title": page.get("title", ""),
                              "relation_kind": "navigation", "placement_state": "unplanned",
                              "manual_override": False, "status": "active", "sort_order": 0,
                              "created_at": _now(), "updated_at": _now()}},
            upsert=True,
        )


async def list_tree(main_id: str) -> list[dict[str, Any]]:
    await ensure_legacy_nodes(main_id)
    db = get_db()
    nodes = [item async for item in db[NODES].find({"main_id": main_id, "status": "active"}).sort([("sort_order", 1), ("title", 1)])]
    page_ids = [item["page_id"] for item in nodes if item.get("page_id")]
    from app.product.knowledge_projection import wiki_pages
    pages = {item['_id']: item for item in await wiki_pages(main_id, [item async for item in
        db.knowledge_wiki_pages.find({'main_id': main_id, '_id': {'$in': page_ids}, 'status': 'active'})])}
    visible = {item["_id"]: item for item in nodes if not item.get("page_id") or item["page_id"] in pages}
    output = []
    for item in nodes:
        if item["_id"] not in visible:
            continue
        page = pages.get(item.get("page_id"))
        output.append({"id": item["_id"], "parentId": item.get("parent_id") if item.get("parent_id") in visible else None,
                       "pageId": item.get("page_id"), "title": page.get('title', item.get('title', '')) if page else item.get('title', ''),
                       "kind": page.get("kind") if page else "category",
                       "description": page.get("description", "") if page else "",
                       "relationKind": item.get("relation_kind", "navigation"),
                       "manualOverride": bool(item.get("manual_override")),
                       "sortOrder": int(item.get("sort_order") or 0)})
    return output


async def _node(main_id: str, node_id: str) -> dict[str, Any]:
    node = await get_db()[NODES].find_one({"_id": node_id, "main_id": main_id, "status": "active"})
    if not node:
        raise HTTPException(status_code=404, detail="Wiki node not found")
    return node


async def _record(main_id: str, node: dict[str, Any], actor: str, reason: str) -> None:
    await get_db()[REVISIONS].insert_one({"_id": uuid4().hex, "main_id": main_id,
                                           "node_id": node["_id"], "actor": actor, "reason": reason,
                                           "at": _now(), "before": {key: node.get(key) for key in
                                           ("parent_id", "title", "relation_kind", "sort_order", "status")}})


async def create_category(main_id: str, title: str, parent_id: str | None, actor: str) -> dict[str, Any]:
    if parent_id:
        await _node(main_id, parent_id)
    title = title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Wiki category title is required")
    db = get_db()
    duplicate = await db[NODES].find_one({"main_id": main_id, "parent_id": parent_id, "status": "active", "title": title})
    if duplicate:
        raise HTTPException(status_code=409, detail="Wiki sibling title already exists")
    node = {"_id": uuid4().hex, "main_id": main_id, "parent_id": parent_id,
            "page_id": None, "title": title, "relation_kind": "navigation",
            "placement_state": "manual", "manual_override": True, "status": "active",
            "sort_order": 0, "created_at": _now(), "updated_at": _now()}
    await db[NODES].insert_one(node)
    await _record(main_id, node, actor, "category_created")
    return node


async def update_node(main_id: str, node_id: str, *, parent_id: str | None, title: str | None,
                      relation_kind: str, sort_order: int, actor: str) -> None:
    db = get_db()
    node = await _node(main_id, node_id)
    if parent_id:
        await _node(main_id, parent_id)
    if parent_id == node_id:
        raise HTTPException(status_code=409, detail="Wiki node cannot be its own parent")
    cursor = parent_id
    while cursor:
        if cursor == node_id:
            raise HTTPException(status_code=409, detail="Wiki tree cycle is not allowed")
        parent = await _node(main_id, cursor)
        cursor = parent.get("parent_id")
    if relation_kind not in {"navigation", "subtopic", "type_of"}:
        raise HTTPException(status_code=422, detail="Unsupported Wiki relation")
    if relation_kind == "type_of":
        parent = await _node(main_id, parent_id) if parent_id else None
        if not node.get("page_id") or not parent or not parent.get("page_id"):
            raise HTTPException(status_code=422, detail="Type-of requires two Wiki pages")
    next_title = title.strip() if title is not None else str(node.get("title") or "")
    if node.get("page_id") and title is not None and next_title != node.get("title"):
        raise HTTPException(status_code=422, detail="Rename the Wiki page instead")
    if not next_title:
        raise HTTPException(status_code=422, detail="Wiki node title is required")
    duplicate = await db[NODES].find_one({"main_id": main_id, "parent_id": parent_id,
                                           "status": "active", "title": next_title,
                                           "_id": {"$ne": node_id}})
    if duplicate:
        raise HTTPException(status_code=409, detail="Wiki sibling title already exists")
    await _record(main_id, node, actor, "manual_update")
    await db[NODES].update_one({"_id": node_id, "main_id": main_id}, {"$set": {
        "parent_id": parent_id, "title": next_title, "relation_kind": relation_kind,
        "sort_order": sort_order, "manual_override": True,
        "placement_state": "manual", "updated_at": _now(),
    }})


async def delete_category(main_id: str, node_id: str, actor: str) -> None:
    db = get_db()
    node = await _node(main_id, node_id)
    if node.get("page_id"):
        raise HTTPException(status_code=409, detail="A Wiki page node cannot be deleted here")
    if await db[NODES].find_one({"main_id": main_id, "parent_id": node_id, "status": "active"}):
        raise HTTPException(status_code=409, detail="Move child nodes before deleting the category")
    await _record(main_id, node, actor, "category_deleted")
    await db[NODES].update_one({"_id": node_id, "main_id": main_id},
                               {"$set": {"status": "retired", "updated_at": _now()}})


async def reconcile_retired_pages(main_id: str) -> None:
    db = get_db()
    nodes = db[NODES]
    async for node in nodes.find({"main_id": main_id, "status": "active", "page_id": {"$type": "string"}}):
        page = await db.knowledge_wiki_pages.find_one({"_id": node["page_id"], "main_id": main_id, "status": "active"}, {"_id": 1})
        if page:
            continue
        await nodes.update_many({"main_id": main_id, "parent_id": node["_id"], "status": "active"},
                                {"$set": {"parent_id": node.get("parent_id"), "updated_at": _now()}})
        await nodes.update_one({"_id": node["_id"], "main_id": main_id},
                               {"$set": {"status": "retired", "updated_at": _now()}})
    changed = True
    while changed:
        changed = False
        async for node in nodes.find({"main_id": main_id, "status": "active", "page_id": None, "manual_override": False}):
            if await nodes.find_one({"main_id": main_id, "status": "active", "parent_id": node["_id"]}):
                continue
            await nodes.update_one({"_id": node["_id"], "main_id": main_id},
                                   {"$set": {"status": "retired", "updated_at": _now()}})
            changed = True
