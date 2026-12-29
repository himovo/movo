import asyncio
import os

import pytest

from app.services.knowledge_catalog import catalog_counts, catalog_status_filter


def test_raw_status_filter_is_preserved():
    assert catalog_status_filter("pending_parse") == {"status": "pending_parse"}


@pytest.mark.skipif(not os.getenv("MOVO_TEST_MONGO"), reason="Requires a MongoDB test database")
def test_catalog_counts_match_filtered_documents():
    from motor.motor_asyncio import AsyncIOMotorClient

    async def check():
        client = AsyncIOMotorClient(os.environ["MOVO_TEST_MONGO"])
        collection = client[os.environ["MOVO_TEST_DB"]]["knowledge_documents"]
        try:
            complete = dict(status="indexed", parse_status="succeeded", index_status="succeeded")
            fixtures = [
                dict(_id="ok", **complete),
                dict(_id="index", status="parsed", parse_status="succeeded", index_status="failed"),
                dict(_id="multiple", status="failed", parse_status="failed", chunk_status="failed"),
                dict(_id="chunk", status="parsed", chunk_status="failed"),
                dict(_id="rebuild", status="indexed", index_status="failed"),
                dict(_id="upload", status="failed"),
                dict(_id="running", status="parsed", index_status="running"),
                dict(_id="deleted", status="failed", deleted_at=True),
                dict(_id="old", status="failed", historical=True),
            ]
            base = {"deleted_at": None}
            # Seed synthetic rows from one existing record without writing to the database.
            pipeline = [
                {"$limit": 1}, {"$project": {"rows": {"$literal": fixtures}}},
                {"$unwind": "$rows"}, {"$replaceRoot": {"newRoot": "$rows"}},
                {"$match": {"historical": {"$ne": True}}},
            ]
            counts = await catalog_counts(collection, base, pipeline)
            assert counts["total"] == 7
            for status, expected in [
                ("failed", {"index", "multiple", "chunk", "rebuild", "upload"}),
                ("indexed", {"ok"}),
            ]:
                query = {**base, **catalog_status_filter(status)}
                rows = await collection.aggregate([*pipeline, {"$match": query}]).to_list(None)
                assert {row["_id"] for row in rows} == expected
                assert counts[status] == len(expected)
        finally:
            client.close()

    asyncio.run(check())
