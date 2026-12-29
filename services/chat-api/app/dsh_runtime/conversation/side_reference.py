"""Bound side recovery to the private parent history visible at fork time."""
from bson import ObjectId
from app.memory.learning import private


async def append_parent_reference(sessions, messages, tenant, child_id, rows):
    child = await sessions.find_one(
        {"main_id": tenant, "_id": child_id, "side_origin": True},
        {"side_parent_id": 1, "side_boundary": 1, "user_id": 1},
    )
    if not child or not child.get("side_boundary"):
        return
    parent = ObjectId(child["side_parent_id"])
    owner = {"main_id": tenant, "user_id": child["user_id"]}
    if not await private(sessions.database, tenant, child["user_id"], child["side_parent_id"]):
        return
    limit = 48 - len(rows)
    cursor = messages.find({
        **owner, "session_id": parent, "seq": {"$lte": child["side_boundary"]},
        "role": {"$in": ["user", "assistant"]},
    }, {"role": 1, "content": 1, "steerings": 1, "_id": 0}, sort=[("seq", -1)], limit=limit)
    rows.extend(await cursor.to_list(length=limit))
