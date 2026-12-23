from __future__ import annotations

import re
from typing import Any

from app.core.db import get_db


def compact_request_text(value: str, limit: int = 100) -> str:
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    if len(text) > limit:
        return text[:limit] + "..."
    return text


def extract_user_question_from_prompt(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    match = re.search(r"用户问题：\s*(.*?)\s*(?:内部知识候选：|$)", text, flags=re.S)
    if match:
        return compact_request_text(match.group(1), 100)
    return compact_request_text(text, 100)


async def load_user_request_texts(rows: list[dict[str, Any]], main_id: str) -> dict[str, str]:
    request_ids = set()
    for row in rows:
        request_id = str(row.get("user_request_id") or "").strip()
        if request_id:
            request_ids.add(request_id)
    if not request_ids:
        return {}

    db = get_db()
    cursor = db.chat_messages.aggregate([
        {"$match": {"main_id": main_id, "message_id": {"$in": list(request_ids)},
                    "message_type": {"$ne": "context_summary"}, "seq": {"$gt": 0},
                    "session_id": {"$ne": None}}},
        {"$project": {"message_id": 1, "session_id": 1, "seq": 1}},
        {"$lookup": {"from": "chat_messages", "let": {"session": "$session_id", "before": "$seq"},
                     "pipeline": [
                         {"$match": {"main_id": main_id, "role": "user",
                                     "message_type": {"$ne": "context_summary"},
                                     "$expr": {"$and": [{"$eq": ["$session_id", "$$session"]},
                                                         {"$lte": ["$seq", "$$before"]}]}}},
                         {"$sort": {"seq": -1}}, {"$limit": 1}, {"$project": {"content": 1}},
                     ], "as": "previous"}},
        {"$unwind": "$previous"},
    ])
    result = {}
    async for row in cursor:
        text = str(row["previous"].get("content") or "").strip()
        if text:
            result[row["message_id"]] = compact_request_text(text)
    return result


async def load_execution_statuses(rows: list[dict[str, Any]], main_id: str) -> dict[str, str]:
    request_ids = set()
    for row in rows:
        request_id = str(row.get("_id") or row.get("user_request_id") or "").strip()
        if request_id:
            request_ids.add(request_id)
    if not request_ids:
        return {}
    db = get_db()
    docs = await db.execution_logs.find(
        {"main_id": main_id, "message_id": {"$in": list(request_ids)}},
        {"message_id": 1, "status": 1},
    ).to_list(length=len(request_ids))
    return {
        str(row.get("message_id") or "").strip(): str(row.get("status") or "").strip()
        for row in docs
        if str(row.get("message_id") or "").strip()
    }
