"""Shared catalog predicates for statistics and list filters."""


def learning_predicates():
    failed = {"$or": [
        {"$eq": [f"${field}", "failed"]}
        for field in ("status", "parse_status", "chunk_status", "index_status")
    ]}
    completed = {"$and": [
        {"$not": [failed]},
        {"$eq": ["$parse_status", "succeeded"]},
        {"$eq": ["$index_status", "succeeded"]},
    ]}
    return {"failed": failed, "indexed": completed}


def catalog_status_filter(value):
    predicate = learning_predicates().get(value)
    return {"$expr": predicate} if predicate else {"status": value}


async def catalog_counts(collection, base, pipeline):
    predicates = learning_predicates()
    for storage in ("local", "oss"):
        predicates[storage] = {"$eq": ["$storage_type", storage]}
    group = {
        key: {"$sum": {"$cond": [predicate, 1, 0]}}
        for key, predicate in predicates.items()
    }
    rows = await collection.aggregate([
        *pipeline, {"$match": base},
        {"$group": {"_id": None, "total": {"$sum": 1}, **group}},
    ]).to_list(length=1)
    row = rows[0] if rows else {}
    return {key: row.get(key, 0) for key in ("total", *predicates)}
