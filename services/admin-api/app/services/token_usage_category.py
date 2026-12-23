"""Partition metered calls by attribution, independent of the model modality."""
from typing import Any, Literal

UsageCategory = Literal["all", "conversation", "other"]


def category_filter(category: UsageCategory) -> dict[str, Any]:
    if category == "all":
        return {}
    # Older gateway calls have a stage but no turn key. Do not guess which
    # conversation an unlinked vision or planning call belongs to.
    linked = [{"stage": "dsh_agent_turn"}, {"user_request_id": {"$type": "string", "$gt": ""}}]
    return {"$or" if category == "conversation" else "$nor": linked}


def usage_category(row: dict[str, Any]) -> str:
    if row.get("stage") == "dsh_agent_turn" or row.get("user_request_id"):
        return "conversation"
    return "other"
