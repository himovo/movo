"""Run during a maintenance window. Never drop or replace existing indexes."""
import asyncio

from app.core.db import close_db, get_db, init_db


async def ensure_indexes(db):
    collection = db.token_usage_logs
    existing = await collection.index_information() if "token_usage_logs" in await db.list_collection_names() else {}
    for field in ("created_at", "updated_at"):
        keys = [("main_id", 1), (field, -1)]
        if not any(index["key"] == keys and not index.get("partialFilterExpression")
                   and not index.get("sparse") for index in existing.values()):
            await collection.create_index(keys)


async def main():
    init_db()
    try:
        await ensure_indexes(get_db())
    finally:
        close_db()


if __name__ == "__main__":
    asyncio.run(main())
