"""Aggregate generated media separately from token usage."""
import logging

from pymongo.errors import PyMongoError

logger = logging.getLogger(__name__)
DIMENSIONS = ("modelId", "model", "kind", "resolution")


async def collect_media_usage(db, main_id, since, end):
    pipeline = [
        {"$match": {"main_id": main_id, "created_at": {"$gte": since, "$lt": end}}},
        {"$group": {
            "_id": {"modelId": "$model_id", "model": "$model", "kind": "$kind",
                    "resolution": "$resolution", "unit": "$unit", "currency": "$currency"},
            "count": {"$sum": 1},
            "inputs": {"$sum": "$inputs"},
            "outputs": {"$sum": "$outputs"},
            "missingOutputs": {"$sum": {"$cond": [{"$eq": ["$outputs", None]}, 1, 0]}},
            "cost": {"$sum": "$cost"},
            "unpriced": {"$sum": {"$cond": [{"$eq": ["$cost", None]}, 1, 0]}},
        }},
        {"$sort": {"count": -1, "_id": 1}},
    ]
    try:
        groups = await db["media_usage"].aggregate(pipeline, maxTimeMS=3500).to_list(length=None)
    except PyMongoError:
        logger.exception("Failed to aggregate media usage")
        return None
    rows = []
    for group in groups:
        if group.pop("missingOutputs"):
            group["outputs"] = None
        dimensions = group.pop("_id")
        rows.append({**dimensions, **group})
    return rows


def visible_media_usage(rows, show_cost):
    if rows is None or show_cost:
        return rows
    # Merge pricing tiers without mutating shared cached rows.
    merged = {}
    for row in rows:
        key = tuple(row.get(field) for field in DIMENSIONS)
        item = merged.setdefault(key, dict(zip(DIMENSIONS, key), count=0, inputs=0, outputs=0))
        item["count"] += row["count"]
        item["inputs"] += row["inputs"]
        if item["outputs"] is None or row["outputs"] is None:
            item["outputs"] = None
        else:
            item["outputs"] += row["outputs"]
    return sorted(merged.values(), key=lambda row: -row["count"])
