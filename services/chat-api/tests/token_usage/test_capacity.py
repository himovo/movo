"""Opt-in load check against an isolated loopback MongoDB database."""
import asyncio
import os
import time
from datetime import datetime, timedelta

import pytest

from app.core import billing, quota_policy
from app.token_usage import dispatcher, TokenUsageRecord


@pytest.mark.skipif(os.getenv("MOVO_TEST_USAGE_LOAD") != "1", reason="Opt-in load check")
def test_metering_load(real_mongo_db, monkeypatch):
    db = real_mongo_db.db
    for module in (billing, quota_policy, dispatcher):
        monkeypatch.setattr(module, "get_db", lambda: db)
    monkeypatch.setenv("MOVO_USAGE_BALANCE", "read")

    async def run():
        logs = db.token_usage_logs
        await logs.create_index("request_id", unique=True)
        await logs.create_index("settlement_due", sparse=True)
        await db.organizations.insert_one(dict(main_id="t", used_points=10000, tier="free"))
        now = datetime.utcnow().replace(microsecond=0)
        await logs.insert_many([dict(main_id="t", user_id=str(i), request_id=f"old{i}",
                                     total_tokens=1, created_at=now) for i in range(10000)])

        async def total():
            return await quota_policy.sum_usage("t", start_at=now, end_at=now + timedelta(days=1))

        assert await total() == 10000
        worker = dispatcher.TokenUsageDispatcher(queue_size=1)
        start = time.monotonic()
        for n in range(0, 1000, 50):
            await asyncio.gather(*(worker.submit(TokenUsageRecord(request_id=str(i), user_id=str(i),
                                   main_id="t", total_tokens=3)) for i in range(n, n + 50)))
        submitted = time.monotonic()
        assert (await db.usage_balances_v1.find_one({"_id.tenant":"t", "_id.user":""}))["tokens"] == 13000
        for _ in range(20):
            await worker.recover()
            if not await logs.find_one({"settlement_due": {"$exists": True}}):
                break
        assert (await db.organizations.find_one({"main_id":"t"}))["used_points"] == 13000
        settled = time.monotonic()
        for _ in range(100):
            assert await asyncio.gather(*(total() for _ in range(100))) == [13000] * 100
        print("submit, settle, reads", submitted-start, settled-submitted, time.monotonic()-settled)
        monkeypatch.setenv("MOVO_USAGE_BALANCE", "off")
        assert await total() == 13000
    real_mongo_db.run(run())
