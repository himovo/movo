"""Resolve a model call to persisted, user-visible conversation messages."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from bson import ObjectId

from app.services.token_audit import attachments, safe_text


def _format_time(value: Any) -> str | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _payload(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(message.get("_id")),
        "role": str(message.get("role") or ""),
        "content": safe_text(message.get("content")),
        "attachments": attachments(message),
        "createdAt": _format_time(message.get("created_at")),
    }


def _call_time(row: dict[str, Any]) -> datetime | None:
    try:
        start = int(row.get("start_time") or 0)
        if start > 0:
            return datetime.fromtimestamp(start / 1000, timezone.utc)
    except (ValueError, TypeError, OverflowError, OSError):
        pass
    return row.get("created_at") if isinstance(row.get("created_at"), datetime) else None


async def load_visible_turn(
    db: Any, row: dict[str, Any], main_id: str, *, language: str = "zh",
    allow_estimate: bool = True,
) -> dict[str, Any]:
    """Resolve one page of visible history using only the authorized usage row."""
    fallback_title = "Conversation details" if language.lower().startswith("en") else "\u5bf9\u8bdd\u8be6\u60c5"
    result = {
        "sessionId": "", "title": fallback_title, "messages": [], "hasTitle": False,
        "match": "unlinked",
    }
    session_id = str(row.get("session_id") or "").strip()
    request_id = str(row.get("user_request_id") or "").strip()
    if not request_id and not allow_estimate:
        return result
    oid = ObjectId(session_id) if ObjectId.is_valid(session_id) else None
    if session_id and not oid:
        binding = await db.agent_kernel_bindings.find_one(
            {"tenant_id": main_id, "kernel_session_id": session_id}, {"conversation_id": 1},
        )
        conversation = (binding or {}).get("conversation_id")
        if ObjectId.is_valid(conversation):
            oid = ObjectId(conversation)

    scope = {"main_id": main_id, "message_type": {"$ne": "context_summary"}}
    if oid:
        scope["session_id"] = oid
    if not oid and not request_id:
        return result
    messages = db.chat_messages
    anchor = None
    if request_id:
        anchor = await messages.find_one({**scope, "message_id": request_id, "role": "assistant"})
        if not anchor:
            anchor = await messages.find_one({**scope, "message_id": request_id, "role": "user"})
        if anchor and not oid:
            oid = anchor.get("session_id")
    if not oid:
        return result
    session = await db.chat_sessions.find_one({"_id": oid, "main_id": main_id}, {"title": 1})
    if not session:
        return {**result, "match": "unavailable"}

    scope["session_id"] = oid
    title = safe_text(session.get("title")).strip()
    result.update(sessionId=str(oid), title=title or fallback_title, hasTitle=bool(title))
    questions = {**scope, "role": "user", "seq": {"$gt": 0}}
    assistant = anchor if anchor and anchor["role"] == "assistant" else None
    user = None
    if anchor:
        user = anchor if not assistant else await messages.find_one(
            {**questions, "seq": {"$gt": 0, "$lt": assistant["seq"]}}, sort=[("seq", -1)],
        )
        result["match"] = "exact"
    elif allow_estimate and (when := _call_time(row)):
        user = await messages.find_one(
            {**questions, "created_at": {"$lte": when}}, sort=[("seq", -1)],
        )
        if user:
            result["match"] = "time"
    if user and not assistant:
        following = await messages.find_one(
            {**scope, "role": {"$in": ["user", "assistant"]}, "seq": {"$gt": user["seq"]}},
            sort=[("seq", 1)],
        )
        if following and following["role"] == "assistant":
            assistant = following
    result["messages"] = [_payload(m) for m in (user, assistant) if m]
    return result
