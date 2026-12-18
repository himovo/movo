"""Tenant-scoped graph administration and provenance-preserving reads."""

import asyncio
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.api.deps import get_current_admin_user
from app.api.routes.knowledge_settings import get_effective_knowledge_settings
from app.core.db import get_db
from app.services.graph_jobs import enqueue_graph, enqueue_graph_removal
from app.services.knowledge_graph_store import graph_health, read_graph
from app.services.knowledge_graph_edits import merge_entities, rename_entity, split_entity
from app.services.wiki_backfill_catalog import list_candidates
from app.services.knowledge_task_catalog import list_generation_tasks

router = APIRouter()


def _tenant(user: dict[str, Any]) -> str:
    return str(user.get("main_id") or "default")


class BackfillRequest(BaseModel):
    documentIds: list[str] = Field(min_length=1, max_length=100)


class RenameRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class MergeRequest(BaseModel):
    sourceId: str = Field(min_length=1, max_length=128)
    targetId: str = Field(min_length=1, max_length=128)


class SplitRequest(BaseModel):
    entityId: str = Field(min_length=1, max_length=128)
    documentId: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=200)


class RelationRequest(BaseModel):
    source: str = Field(min_length=1, max_length=128)
    target: str = Field(min_length=1, max_length=128)
    type: str = Field(min_length=1, max_length=80)


async def _audit(main_id: str, user: dict, action: str, details: dict) -> None:
    await get_db().knowledge_graph_edits.insert_one({
        "main_id": main_id, "actor": str(user.get("username") or ""),
        "action": action, "details": details, "at": datetime.now(timezone.utc),
    })


@router.get("/status")
async def get_graph_status(current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    config = await get_effective_knowledge_settings(_tenant(current_user))
    connected = False
    if config.get("graph", {}).get("enabled"):
        try:
            connected = await asyncio.to_thread(graph_health)
        except Exception:
            pass
    return {"enabled": bool(config.get("graph", {}).get("enabled")), "connected": connected}


@router.get("/overview")
async def get_graph_overview(center: str = "", query: str = "", limit: int = Query(default=100, ge=1, le=200),
                             current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    main_id = _tenant(current_user)
    config = await get_effective_knowledge_settings(main_id)
    if not config.get("graph", {}).get("enabled"):
        raise HTTPException(status_code=409, detail="Knowledge graph is disabled")
    try:
        return await read_graph(main_id, center=center[:128], query=query.strip()[:100], limit=limit)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Knowledge graph backend unavailable") from exc


@router.get("/documents")
async def list_graph_documents(current_user: dict = Depends(get_current_admin_user)) -> list[dict[str, Any]]:
    cursor = get_db().knowledge_documents.find({
        "main_id": _tenant(current_user), "deleted_at": None,
        "graph_status": {"$in": ["queued", "running", "ready", "failed"]},
        "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}],
    }, {"_id": 1, "name": 1, "graph_status": 1, "graph_stage": 1, "graph_progress": 1,
        "graph_error": 1, "graph_node_count": 1, "graph_fact_count": 1,
        "graph_generation_id": 1, "active_generation_id": 1}).sort("updated_at", -1)
    documents = [{"id": str(doc["_id"]), "name": doc.get("name") or "",
             "status": doc.get("graph_status") or "not_started", "stage": doc.get("graph_stage") or "",
             "progress": int(doc.get("graph_progress") or 0), "error": doc.get("graph_error") or "",
             "nodeCount": int(doc.get("graph_node_count") or 0), "factCount": int(doc.get("graph_fact_count") or 0),
             "current": bool(doc.get("graph_status") == "ready" and
                             str(doc.get("graph_generation_id") or "") == str(doc.get("active_generation_id") or ""))}
            async for doc in cursor]
    failed_cleanup = get_db().knowledge_documents.find({
        "main_id": _tenant(current_user), "deleted_at": {"$ne": None},
        "graph_cleanup_status": {"$in": ["pending", "failed"]},
        "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}],
    }, {"_id": 1, "name": 1, "graph_cleanup_error": 1})
    async for doc in failed_cleanup:
        documents.append({"id": str(doc["_id"]), "name": doc.get("name") or "",
                          "status": "cleanup_failed", "stage": "cleanup_failed", "progress": 0,
                          "error": doc.get("graph_cleanup_error") or "", "nodeCount": 0,
                          "factCount": 0, "current": False})
    return documents


@router.get("/tasks")
async def list_graph_tasks(page: int = Query(default=1, ge=1),
                           pageSize: int = Query(default=20, ge=1, le=100),
                           current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    return await list_generation_tasks(_tenant(current_user), "graph", page, pageSize)


@router.post("/cleanup/{document_id}/retry")
async def retry_graph_cleanup(document_id: str, current_user: dict = Depends(get_current_admin_user)) -> dict[str, str]:
    main_id = _tenant(current_user)
    selector = {"_id": document_id, "main_id": main_id, "deleted_at": {"$ne": None},
                "graph_cleanup_status": {"$in": ["pending", "failed"]}}
    result = await get_db().knowledge_documents.update_one(selector,
        {"$set": {"graph_cleanup_status": "queued", "graph_cleanup_error": ""}})
    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Graph cleanup is not pending")
    try:
        job_id = await asyncio.to_thread(enqueue_graph_removal, main_id, document_id)
    except Exception as exc:
        await get_db().knowledge_documents.update_one({"_id": document_id, "main_id": main_id},
            {"$set": {"graph_cleanup_status": "failed", "graph_cleanup_error": str(exc)[:1200]}})
        raise HTTPException(status_code=503, detail="Graph cleanup queue unavailable") from exc
    await _audit(main_id, current_user, "retry_cleanup", {"documentId": document_id})
    return {"jobId": job_id}


@router.get("/backfill-candidates")
async def graph_backfill_candidates(query: str = "", directoryId: str = "",
                                    page: int = Query(default=1, ge=1),
                                    pageSize: int = Query(default=20, ge=1, le=100),
                                    current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    result = await list_candidates(_tenant(current_user), query=query, directory_id=directoryId,
                                   page=page, page_size=pageSize)
    ids = [item["id"] for item in result["items"]]
    docs = {str(doc["_id"]): doc async for doc in get_db().knowledge_documents.find(
        {"main_id": _tenant(current_user), "_id": {"$in": ids}},
        {"_id": 1, "graph_status": 1, "graph_node_count": 1, "graph_generation_id": 1, "active_generation_id": 1})}
    for item in result["items"]:
        doc = docs.get(item["id"], {})
        item["status"] = doc.get("graph_status") or "not_started"
        item["nodeCount"] = int(doc.get("graph_node_count") or 0)
        item["current"] = bool(item["status"] == "ready" and
                               str(doc.get("graph_generation_id") or "") == str(doc.get("active_generation_id") or ""))
    return result


@router.post("/backfill")
async def backfill_graph(payload: BackfillRequest, current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any]:
    main_id = _tenant(current_user)
    config = await get_effective_knowledge_settings(main_id, include_secrets=True)
    if not config.get("graph", {}).get("enabled"):
        raise HTTPException(status_code=409, detail="Enable knowledge graph before backfill")
    jobs = []
    for document_id in dict.fromkeys(payload.documentIds):
        document = await get_db().knowledge_documents.find_one({
            "_id": document_id, "main_id": main_id, "status": "indexed", "deleted_at": None,
            "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}],
        })
        if not document:
            continue
        try:
            job_id = await enqueue_graph(document, config, automatic=False)
            jobs.append({"documentId": document_id, "jobId": job_id, "status": "queued"})
        except Exception as exc:
            jobs.append({"documentId": document_id, "status": "failed", "error": str(exc)[:300]})
    return {"jobs": jobs}


@router.put("/entities/{entity_id}")
async def rename_graph_entity(entity_id: str, payload: RenameRequest,
                              current_user: dict = Depends(get_current_admin_user)) -> dict[str, bool]:
    main_id = _tenant(current_user)
    if not await asyncio.to_thread(rename_entity, main_id, entity_id, payload.title.strip()):
        raise HTTPException(status_code=404, detail="Graph entity not found")
    await _audit(main_id, current_user, "rename", {"entityId": entity_id, "title": payload.title})
    return {"success": True}


@router.post("/entities/merge")
async def merge_graph_entities(payload: MergeRequest,
                               current_user: dict = Depends(get_current_admin_user)) -> dict[str, bool]:
    main_id = _tenant(current_user)
    merged = await asyncio.to_thread(merge_entities, main_id, payload.sourceId, payload.targetId)
    if not merged:
        raise HTTPException(status_code=422, detail="Entities must exist and have the same kind")
    kind, name_key, document_ids = merged
    for document_id in document_ids:
        await get_db().knowledge_graph_identity_overrides.update_one(
            {"main_id": main_id, "document_id": document_id, "kind": kind, "name_key": name_key},
            {"$set": {"entity_id": payload.targetId, "updated_at": datetime.now(timezone.utc)}},
            upsert=True,
        )
    await _audit(main_id, current_user, "merge", payload.model_dump())
    return {"success": True}


@router.post("/entities/split")
async def split_graph_entity(payload: SplitRequest,
                             current_user: dict = Depends(get_current_admin_user)) -> dict[str, str]:
    main_id = _tenant(current_user)
    document = await get_db().knowledge_documents.find_one({
        "_id": payload.documentId, "main_id": main_id, "deleted_at": None,
        "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}],
    }, {"_id": 1})
    if not document:
        raise HTTPException(status_code=404, detail="Source document not found")
    try:
        entity_id, kind, name_key = await asyncio.to_thread(
            split_entity, main_id, payload.entityId, payload.documentId, payload.title.strip())
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    await get_db().knowledge_graph_identity_overrides.update_one(
        {"main_id": main_id, "document_id": payload.documentId, "kind": kind, "name_key": name_key},
        {"$set": {"entity_id": entity_id, "title": payload.title.strip(), "updated_at": datetime.now(timezone.utc)}},
        upsert=True,
    )
    await _audit(main_id, current_user, "split", {**payload.model_dump(), "newEntityId": entity_id})
    return {"id": entity_id}


@router.post("/relations/hide")
async def hide_graph_relation(payload: RelationRequest,
                              current_user: dict = Depends(get_current_admin_user)) -> dict[str, bool]:
    main_id = _tenant(current_user)
    selector = {"main_id": main_id, "source": payload.source, "target": payload.target, "type": payload.type}
    await get_db().knowledge_graph_hidden_relations.update_one(
        selector, {"$set": {"hidden": True, "updated_at": datetime.now(timezone.utc)}}, upsert=True)
    await _audit(main_id, current_user, "hide_relation", payload.model_dump())
    return {"success": True}


@router.post("/relations/show")
async def show_graph_relation(payload: RelationRequest,
                              current_user: dict = Depends(get_current_admin_user)) -> dict[str, bool]:
    main_id = _tenant(current_user)
    await get_db().knowledge_graph_hidden_relations.delete_one({
        "main_id": main_id, "source": payload.source, "target": payload.target, "type": payload.type})
    await _audit(main_id, current_user, "show_relation", payload.model_dump())
    return {"success": True}
