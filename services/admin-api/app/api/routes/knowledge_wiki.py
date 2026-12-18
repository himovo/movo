"""Tenant-scoped organization Wiki administration."""

import re
from datetime import datetime, timezone
from typing import Any, Literal

from bson import ObjectId

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.api.deps import get_current_admin_user
from app.api.routes.knowledge_settings import get_effective_knowledge_settings
from app.core.db import get_db
from app.services.usage_store import usage_counts
from app.services.wiki_jobs import enqueue_wiki
from app.services.wiki_backfill_catalog import list_candidates
from app.services.wiki_links import rebuild_links
from app.services.wiki_graph import GRAPH_LIMIT, graph_pages, search_graph_pages
from app.services.knowledge_task_catalog import list_generation_tasks

router = APIRouter()


def _tenant(user: dict[str, Any]) -> str:
    return str(user.get("main_id") or "default")


def _view(page: dict[str, Any]) -> dict[str, Any]:
    return {"id": str(page["_id"]), "kind": page.get("kind"), "title": page.get("title", ""), "description": page.get("description", ""), "body": page.get("body", ""), "aliases": page.get("aliases", []), "links": page.get("links", []), "sources": page.get("sources", []), "status": page.get("status", "active"), "manualOverride": bool(page.get("manual_override")), "reviewRequired": bool(page.get("review_required")), "updatedAt": page.get("updated_at")}


class WikiEdit(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    description: str = Field(default="", max_length=2000)
    body: str = Field(default="", max_length=100000)
    aliases: list[str] = Field(default_factory=list, max_length=50)


class BackfillRequest(BaseModel):
    documentIds: list[str] = Field(min_length=1, max_length=100)


@router.get("/graph")
async def get_wiki_graph(
    mode: Literal["overview", "focus"] = "overview", center: str = "",
    kinds: str = "", limit: int = Query(default=GRAPH_LIMIT, ge=1, le=800),
    current_user: dict = Depends(get_current_admin_user),
) -> dict[str, Any]:
    if mode == "focus" and not center.strip():
        raise HTTPException(status_code=422, detail="Focus center is required")
    filters = [kind for kind in kinds.split(",") if kind] if kinds else None
    if filters is not None and any(kind not in {"summary", "concept", "entity"} for kind in filters):
        raise HTTPException(status_code=422, detail="Invalid Wiki page kind")
    return await graph_pages(_tenant(current_user), mode=mode, center=center,
                             kinds=filters, limit=limit)


@router.get("/graph/search")
async def search_wiki_graph(
    query: str = "", current_user: dict = Depends(get_current_admin_user),
) -> list[dict[str, str]]:
    return await search_graph_pages(_tenant(current_user), query)


@router.get("/pages")
async def list_pages(
    query: str = "", kind: Literal["all", "index", "summary", "concept", "entity"] = "all",
    directoryId: str = "",
    page: int = Query(default=1, ge=1), pageSize: int = Query(default=30, ge=1, le=100),
    current_user: dict = Depends(get_current_admin_user),
) -> dict[str, Any]:
    selector: dict[str, Any] = {"main_id": _tenant(current_user), "status": "active"}
    if kind != "all":
        selector["kind"] = kind
    if directoryId:
        db = get_db()
        directory = await db.knowledge_directories.find_one({"_id": directoryId, "main_id": _tenant(current_user), "deleted_at": None})
        if not directory:
            raise HTTPException(status_code=404, detail="Knowledge directory not found")
        descendants = await db.knowledge_directories.find({"main_id": _tenant(current_user), "path_ids": directoryId, "deleted_at": None}, {"_id": 1}).to_list(length=5000)
        directory_ids = [directoryId, *(str(item["_id"]) for item in descendants)]
        document_ids = [str(item["_id"]) async for item in db.knowledge_documents.find({"main_id": _tenant(current_user), "knowledge_base_id": {"$in": directory_ids}, "deleted_at": None, "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}]}, {"_id": 1})]
        selector["sources.documentId"] = {"$in": document_ids}
    if query.strip():
        term = re.compile(re.escape(query.strip()[:100]), re.I)
        selector["$or"] = [{"title": term}, {"aliases": term}, {"description": term}, {"body": term}]
    collection = get_db().knowledge_wiki_pages
    from app.product.knowledge_lifecycle import policy
    if getattr(policy(), 'project_wiki_pages', None):
        from app.product.knowledge_projection import wiki_pages
        rows = await wiki_pages(_tenant(current_user), [item async for item in collection.find(selector).sort([('kind', 1), ('title', 1)])])
        return {'items': [_view(item) for item in rows[(page-1)*pageSize:page*pageSize]], 'total': len(rows)}
    total = await collection.count_documents(selector)
    cursor = collection.find(selector).sort([("kind", 1), ("title", 1)]).skip((page - 1) * pageSize).limit(pageSize)
    return {"items": [_view(item) async for item in cursor], "total": total}


@router.get("/documents")
async def list_backfill_documents(current_user: dict = Depends(get_current_admin_user)) -> list[dict[str, Any]]:
    selector = {"main_id": _tenant(current_user), "status": "indexed", "deleted_at": None, "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}]}
    cursor = get_db().knowledge_documents.find(selector, {"_id": 1, "name": 1, "wiki_status": 1, "wiki_stage": 1, "wiki_progress": 1, "wiki_error": 1, "wiki_page_count": 1, "wiki_updated_at": 1, "wiki_generation_id": 1, "active_generation_id": 1}).sort("updated_at", -1)
    return [{"id": str(doc["_id"]), "name": doc.get("name", ""), "status": doc.get("wiki_status", "not_started"),
             "stage": doc.get("wiki_stage", ""), "progress": int(doc.get("wiki_progress") or 0),
             "pageCount": int(doc.get("wiki_page_count") or 0), "updatedAt": doc.get("wiki_updated_at"),
             "error": doc.get("wiki_error", ""), "current": bool(doc.get("wiki_status") == "ready" and str(doc.get("wiki_generation_id") or "") == str(doc.get("active_generation_id") or ""))} async for doc in cursor]


@router.get("/tasks")
async def list_wiki_tasks(page: int = Query(default=1, ge=1),
                          pageSize: int = Query(default=20, ge=1, le=100),
                          current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    return await list_generation_tasks(_tenant(current_user), "wiki", page, pageSize)


@router.get("/backfill-candidates")
async def list_backfill_candidates(
    query: str = "", directoryId: str = "",
    page: int = Query(default=1, ge=1), pageSize: int = Query(default=20, ge=1, le=100),
    current_user: dict = Depends(get_current_admin_user),
) -> dict[str, Any]:
    return await list_candidates(_tenant(current_user), query=query, directory_id=directoryId,
                                 page=page, page_size=pageSize)


@router.post("/backfill")
async def backfill(payload: BackfillRequest, current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    main_id = _tenant(current_user)
    config = await get_effective_knowledge_settings(main_id, include_secrets=True)
    if not config.get("wiki", {}).get("enabled"):
        raise HTTPException(status_code=409, detail="Enable Wiki before backfill")
    jobs = []
    for document_id in dict.fromkeys(payload.documentIds):
        document = await get_db().knowledge_documents.find_one({"_id": document_id, "main_id": main_id, "status": "indexed", "deleted_at": None, "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}]})
        if not document:
            continue
        try:
            job_id = await enqueue_wiki(document, config, automatic=False)
            jobs.append({"documentId": document_id, "jobId": job_id, "status": "queued"})
        except Exception as exc:
            jobs.append({"documentId": document_id, "status": "failed", "error": str(exc)[:300]})
    return {"jobs": jobs}


@router.get("/pages/{page_id}")
async def get_page(page_id: str, current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    db = get_db()
    page = await db.knowledge_wiki_pages.find_one({"_id": page_id, "main_id": _tenant(current_user), "status": "active"})
    if not page:
        raise HTTPException(status_code=404, detail="Wiki page not found")
    from app.product.knowledge_projection import wiki_pages
    projected = await wiki_pages(_tenant(current_user), [page])
    if not projected: raise HTTPException(status_code=404, detail='Wiki page has no published sources')
    page = projected[0]
    linked = db.knowledge_wiki_pages.find({"_id": {"$in": page.get("links", [])}, "main_id": _tenant(current_user), "status": "active"}, {"_id": 1, "title": 1, "aliases": 1})
    related = [item async for item in linked]
    targets = [{"id": str(item["_id"]), "title": str(name).strip()}
               for item in related for name in [item.get("title", ""), *(item.get("aliases") or [])]
               if isinstance(name, str) and len(name.strip()) >= 2]
    unique_targets = list({(target["id"], target["title"].casefold()): target for target in targets}.values())
    name_counts: dict[str, int] = {}
    for target in unique_targets:
        key = target["title"].casefold()
        name_counts[key] = name_counts.get(key, 0) + 1
    self_names = {str(name).strip().casefold() for name in [page.get("title", ""), *(page.get("aliases") or [])] if str(name).strip()}
    source_ids = [str(source.get("documentId") or "") for source in page.get("sources", []) if source.get("documentId")]
    source_cursor = db.knowledge_documents.find({"_id": {"$in": source_ids}, "main_id": _tenant(current_user)}, {"_id": 1, "name": 1})
    source_names = {str(doc["_id"]): doc.get("name") or "" async for doc in source_cursor}
    counts = await usage_counts(_tenant(current_user), 'wiki', [page_id])
    return {**_view(page), "usage": counts.get(page_id, {"questionCount": 0, "viewCount": 0}), "linkTitles": {str(item["_id"]): item.get("title", "") for item in related},
            "documentNames": source_names,
            "linkTargets": [target for target in unique_targets if name_counts[target["title"].casefold()] == 1
                            and target["title"].casefold() not in self_names]}


@router.put("/pages/{page_id}")
async def edit_page(page_id: str, payload: WikiEdit, current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    db = get_db()
    main_id = _tenant(current_user)
    page = await db.knowledge_wiki_pages.find_one({"_id": page_id, "main_id": main_id, "status": "active"})
    if not page:
        raise HTTPException(status_code=404, detail="Wiki page not found")
    await db.knowledge_wiki_revisions.insert_one({"main_id": main_id, "page_id": page_id, "reason": "manual_edit", "at": datetime.now(timezone.utc), "actor": str(current_user.get("username") or ""), "title": page.get("title"), "description": page.get("description"), "body": page.get("body"), "sources": page.get("sources", []), "links": page.get("links", []), "aliases": page.get("aliases", [])})
    await db.knowledge_wiki_pages.update_one({"_id": page_id, "main_id": main_id}, {"$set": {"title": payload.title, "description": payload.description, "body": payload.body, "aliases": payload.aliases, "manual_override": True, "review_required": False, "updated_at": datetime.now(timezone.utc)}})
    await db.knowledge_wiki_nodes.update_one({"main_id": main_id, "page_id": page_id, "status": "active"}, {"$set": {"title": payload.title, "updated_at": datetime.now(timezone.utc)}})
    await rebuild_links(main_id)
    return _view(await db.knowledge_wiki_pages.find_one({"_id": page_id, "main_id": main_id}))


@router.get("/pages/{page_id}/revisions")
async def list_revisions(page_id: str, current_user: dict = Depends(get_current_admin_user)) -> list[dict[str, Any]]:
    main_id = _tenant(current_user)
    cursor = get_db().knowledge_wiki_revisions.find({"main_id": main_id, "page_id": page_id}).sort("at", -1).limit(100)
    return [{"id": str(item["_id"]), "at": item.get("at"), "reason": item.get("reason"), "actor": item.get("actor", ""), "title": item.get("title", ""), "body": item.get("body", "")} async for item in cursor]


@router.post("/pages/{page_id}/revisions/{revision_id}/restore")
async def restore_revision(page_id: str, revision_id: str, current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    db = get_db()
    main_id = _tenant(current_user)
    page = await db.knowledge_wiki_pages.find_one({"_id": page_id, "main_id": main_id, "status": "active"})
    revision_keys = [revision_id, ObjectId(revision_id)] if ObjectId.is_valid(revision_id) else [revision_id]
    revision = await db.knowledge_wiki_revisions.find_one({"_id": {"$in": revision_keys}, "page_id": page_id, "main_id": main_id})
    if not page or not revision:
        raise HTTPException(status_code=404, detail="Wiki revision not found")
    await db.knowledge_wiki_revisions.insert_one({"main_id": main_id, "page_id": page_id, "reason": "before_restore", "at": datetime.now(timezone.utc), "actor": str(current_user.get("username") or ""), "title": page.get("title"), "description": page.get("description"), "body": page.get("body"), "sources": page.get("sources", []), "links": page.get("links", []), "aliases": page.get("aliases", [])})
    patch = {key: revision.get(key) for key in ("title", "description", "body", "aliases", "links")}
    patch.update({"manual_override": True, "review_required": False, "updated_at": datetime.now(timezone.utc)})
    await db.knowledge_wiki_pages.update_one({"_id": page_id, "main_id": main_id}, {"$set": patch})
    if revision.get("title"):
        await db.knowledge_wiki_nodes.update_one({"main_id": main_id, "page_id": page_id, "status": "active"}, {"$set": {"title": revision["title"], "updated_at": datetime.now(timezone.utc)}})
    await rebuild_links(main_id)
    return _view(await db.knowledge_wiki_pages.find_one({"_id": page_id, "main_id": main_id}))
