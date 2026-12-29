async def catalog_counts(collection, base, pipeline):
    fields = {"indexed": "status", "failed": "status", "local": "storage_type", "oss": "storage_type"}
    group = {
        key: {"$sum": {"$cond": [{"$eq": [f"${field}", key]}, 1, 0]}}
        for key, field in fields.items()
    }
    rows = await collection.aggregate([
        *pipeline, {"$match": base},
        {"$group": {"_id": None, "total": {"$sum": 1}, **group}},
    ]).to_list(length=1)
    row = rows[0] if rows else {}
    return {key: row.get(key, 0) for key in ("total", *fields)}
