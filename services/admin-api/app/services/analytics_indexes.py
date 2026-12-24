"""Run during a maintenance window. Never drop or replace existing indexes."""
import asyncio

from app.core.db import close_db, get_db, init_db


async def ensure_indexes(db):
    collections = set(await db.list_collection_names())
    for name, tenant, field in (
        ("token_usage_logs", "main_id", "created_at"),
        ("token_usage_logs", "main_id", "updated_at"),
        ("kernel_event_projections", "tenant_id", "created_at"),
        ("knowledge_usage_events", "main_id", "created_at"),
    ):
        collection = db[name]
        existing = await collection.index_information() if name in collections else {}
        keys = [(tenant, 1), (field, -1)]
        if not any(index["key"][:2] == keys and not index.get("partialFilterExpression")
                   and not index.get("sparse") for index in existing.values()):
            await collection.create_index(keys)
            collections.add(name)


async def main():
    init_db()
    try:
        await ensure_indexes(get_db())
    finally:
        close_db()


if __name__ == "__main__":
    asyncio.run(main())
