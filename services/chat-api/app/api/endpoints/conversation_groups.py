"""User-defined conversation groups for organizing ordinary sidebar chats."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Header
from pydantic import BaseModel, Field

from app.api.endpoints.auth import _resolve_session_user
from app.core.db import get_db
from app.core.tenant import resolve_main_id

router = APIRouter(tags=["conversation-groups"])

GroupColor = Literal["slate", "blue", "violet", "emerald", "amber", "rose"]
ALLOWED_COLORS = {"slate", "blue", "violet", "emerald", "amber", "rose"}


class ConversationGroupItem(BaseModel):
    id: str = Field(min_length=1, max_length=120)
    name: str = Field(min_length=1, max_length=80)
    color: GroupColor = "blue"
    session_ids: list[str] = Field(default_factory=list, max_length=500)


class ConversationGroupsSavePayload(BaseModel):
    groups: list[ConversationGroupItem] = Field(default_factory=list, max_length=60)


class ApiResponse(BaseModel):
    code: int = 0
    message: str | None = None
    data: object | None = None


async def _identity(authorization: str | None) -> tuple[str, str]:
    resolved = await _resolve_session_user(authorization if isinstance(authorization, str) else None)
    return resolve_main_id(resolved["main_id"]), str(resolved["user"].get("_id") or "")


def _normalize_groups(raw_groups: list[dict]) -> list[dict]:
    seen_group_ids: set[str] = set()
    claimed_sessions: set[str] = set()
    normalized: list[dict] = []
    for item in raw_groups:
        gid = str(item.get("id") or "").strip()
        name = str(item.get("name") or "").strip()
        if not gid or not name or gid in seen_group_ids:
            continue
        seen_group_ids.add(gid)
        color = str(item.get("color") or "blue")
        if color not in ALLOWED_COLORS:
            color = "blue"
        session_ids: list[str] = []
        for raw_sid in item.get("session_ids") or []:
            sid = str(raw_sid or "").strip()
            if sid and sid not in claimed_sessions:
                claimed_sessions.add(sid)
                session_ids.append(sid)
        normalized.append({
            "id": gid,
            "name": name[:80],
            "color": color,
            "session_ids": session_ids,
        })
    return normalized


@router.get("/conversation-groups", response_model=ApiResponse)
async def get_conversation_groups(authorization: str | None = Header(default=None)):
    main_id, user_id = await _identity(authorization)
    doc = await get_db().user_conversation_groups.find_one({"main_id": main_id, "user_id": user_id})
    groups = _normalize_groups(doc.get("groups") or []) if doc else []
    return ApiResponse(data={"groups": groups, "updated_at": doc.get("updated_at") if doc else None})


@router.put("/conversation-groups", response_model=ApiResponse)
async def save_conversation_groups(
    payload: ConversationGroupsSavePayload,
    authorization: str | None = Header(default=None),
):
    main_id, user_id = await _identity(authorization)
    now = datetime.utcnow()
    groups = _normalize_groups([item.model_dump() for item in payload.groups])
    scope = {"main_id": main_id, "user_id": user_id}
    await get_db().user_conversation_groups.update_one(
        scope,
        {"$set": {"groups": groups, "updated_at": now}, "$setOnInsert": {"created_at": now}},
        upsert=True,
    )
    return ApiResponse(data={"groups": groups, "updated_at": now})
