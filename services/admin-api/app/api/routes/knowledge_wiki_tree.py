"""Tenant-scoped Wiki navigation tree routes."""

from typing import Any, Literal
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.api.routes.knowledge_settings import get_effective_knowledge_settings
from app.services.wiki_jobs import enqueue_wiki_tree
from app.services.wiki_tree import create_category, delete_category, list_tree, update_node
from app.services.wiki_read_state import mark_all_read, mark_read, user_key, with_read_state

router = APIRouter()


def _tenant(user: dict[str, Any]) -> str:
    return str(user.get("main_id") or "default")


def _actor(user: dict[str, Any]) -> str:
    return str(user.get("username") or "")


class CategoryCreate(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    parentId: str | None = None


class NodeUpdate(BaseModel):
    parentId: str | None = None
    title: str | None = Field(default=None, max_length=250)
    relationKind: Literal["navigation", "subtopic", "type_of"] = "navigation"
    sortOrder: int = Field(default=0, ge=0)


@router.get("")
async def get_tree(current_user: dict = Depends(get_current_admin_user)) -> list[dict[str, Any]]:
    main_id = _tenant(current_user)
    return await with_read_state(main_id, user_key(current_user), await list_tree(main_id))


@router.post("/nodes/{node_id}/read", status_code=204)
async def read_tree_node(node_id: str, current_user: dict = Depends(get_current_admin_user)) -> None:
    await mark_read(_tenant(current_user), user_key(current_user), node_id)


@router.post("/read-all", status_code=204)
async def read_all_tree_nodes(current_user: dict = Depends(get_current_admin_user)) -> None:
    await mark_all_read(_tenant(current_user), user_key(current_user))


@router.post("/rebuild")
async def rebuild_existing_tree(current_user: dict = Depends(get_current_admin_user)) -> dict[str, str]:
    main_id = _tenant(current_user)
    config = await get_effective_knowledge_settings(main_id, include_secrets=True)
    if not config.get("wiki", {}).get("enabled"):
        raise HTTPException(status_code=409, detail="Enable Wiki before rebuilding its tree")
    job_id = enqueue_wiki_tree(main_id, config)
    now = datetime.now(timezone.utc)
    await get_db().knowledge_wiki_tree_jobs.update_one(
        {"_id": job_id, "main_id": main_id},
        {"$setOnInsert": {"status": "queued", "stage": "queued", "error": "",
                          "created_at": now, "updated_at": now}},
        upsert=True,
    )
    return {"jobId": job_id}


@router.get("/rebuild/status")
async def get_rebuild_status(current_user: dict = Depends(get_current_admin_user)) -> dict[str, Any] | None:
    job = await get_db().knowledge_wiki_tree_jobs.find_one(
        {"main_id": _tenant(current_user)}, sort=[("created_at", -1)],
    )
    if not job:
        return None
    return {"jobId": str(job["_id"]), "status": job.get("status", "queued"),
            "stage": job.get("stage", "queued"), "error": job.get("error", ""),
            "updatedAt": job.get("updated_at")}


@router.post("/categories")
async def add_category(payload: CategoryCreate, current_user: dict = Depends(get_current_admin_user)) -> list[dict[str, Any]]:
    main_id = _tenant(current_user)
    await create_category(main_id, payload.title, payload.parentId, _actor(current_user))
    return await list_tree(main_id)


@router.put("/nodes/{node_id}")
async def edit_node(node_id: str, payload: NodeUpdate, current_user: dict = Depends(get_current_admin_user)) -> list[dict[str, Any]]:
    main_id = _tenant(current_user)
    await update_node(main_id, node_id, parent_id=payload.parentId, title=payload.title,
                      relation_kind=payload.relationKind, sort_order=payload.sortOrder,
                      actor=_actor(current_user))
    return await list_tree(main_id)


@router.delete("/categories/{node_id}")
async def remove_category(node_id: str, current_user: dict = Depends(get_current_admin_user)) -> list[dict[str, Any]]:
    main_id = _tenant(current_user)
    await delete_category(main_id, node_id, _actor(current_user))
    return await list_tree(main_id)
