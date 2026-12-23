"""Find turn keys for visible questions without matching later prompts containing history."""
from typing import Any


async def question_keys(db: Any, tenant: str, regex: dict[str, str]) -> list[str]:
    scope = {"main_id": tenant, "message_type": {"$ne": "context_summary"}}
    cursor = db.chat_messages.aggregate([
        {"$match": {**scope, "role": "user", "session_id": {"$ne": None},
                    "seq": {"$gt": 0}, "content": regex}},
        {"$lookup": {
            "from": "chat_messages", "let": {"sid": "$session_id", "start": "$seq"},
            "pipeline": [
                {"$match": {**scope, "role": {"$in": ["user", "assistant"]},
                            "$expr": {"$and": [{"$eq": ["$session_id", "$$sid"]},
                                                {"$gt": ["$seq", "$$start"]}]}}},
                {"$sort": {"seq": 1}}, {"$limit": 1},
                {"$project": {"message_id": 1, "role": 1}},
            ], "as": "following",
        }},
        {"$project": {"message_id": 1, "next": {"$arrayElemAt": ["$following", 0]}}},
    ])
    keys = set()
    async for question in cursor:
        following = question.get("next") or {}
        if question.get("message_id"):
            keys.add(question["message_id"])
        if following.get("role") == "assistant" and following.get("message_id"):
            keys.add(following["message_id"])
    return sorted(keys)
