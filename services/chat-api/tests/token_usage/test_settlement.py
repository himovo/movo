import asyncio
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest

from app.core import billing, quota_policy
from app.token_usage import dispatcher, TokenUsageRecord


def test_resume_and_balance(real_mongo_db, monkeypatch):
    db = real_mongo_db.db
    for module in (billing, quota_policy, dispatcher):
        monkeypatch.setattr(module, "get_db", lambda: db)
    monkeypatch.setenv("MOVO_USAGE_BALANCE", "read")

    async def run():
        logs = db.token_usage_logs
        await logs.create_index("request_id", unique=True)
        await db.organizations.insert_one(dict(main_id="t", used_points=91, tier="free"))
        now = datetime.utcnow().replace(microsecond=0)
        await logs.insert_one(dict(main_id="t", user_id="u", request_id="legacy", total_tokens=91, created_at=now))
        async def total(user=""):
            return await quota_policy.sum_usage("t", user_id=user, start_at=now, end_at=now+timedelta(days=1))
        assert await total() == await total("u") == 91
        worker = dispatcher.TokenUsageDispatcher(queue_size=1)
        def row(n):
            return TokenUsageRecord(request_id=str(n), main_id="t", user_id="u", total_tokens=3)
        await worker.submit(row(0))
        original = type(logs).update_one
        async def crash(self, *args, **kwargs):
            if self.name == logs.name:
                raise RuntimeError("simulated crash")
            return await original(self, *args, **kwargs)
        with patch.object(type(logs), "update_one", crash), pytest.raises(RuntimeError):
            await worker._process(row(0))
        assert (await db.organizations.find_one({"main_id":"t"}))["used_points"] == 94
        await asyncio.gather(*(worker.submit(row(i)) for i in range(1, 21)))
        assert await total() == await total("u") == 154
        await worker.submit(row(1))
        assert await total() == 154
        other = dispatcher.TokenUsageDispatcher()
        await asyncio.gather(worker.recover(), other.recover())
        await other.recover()
        assert await logs.count_documents({"settlement_due":{"$exists":True}}) == 0
        org = await db.organizations.find_one({"main_id":"t"})
        assert org["used_points"] == 154 and not org.get("usage_receipts_v1")
        assert "settled_at" not in await logs.find_one({"request_id":"legacy"})
        await worker.start()
        try:
            for i in range(21, 31):
                await worker.submit(row(i))
        finally:
            await worker.stop()
        await other.recover()
        assert (await db.organizations.find_one({"main_id":"t"}))["used_points"] == 184
        assert await total("u") == 184
    real_mongo_db.run(run())


def test_batch_crash_and_period_rollover(real_mongo_db, monkeypatch):
    from app.token_usage.settlement import settle_batch
    db = real_mongo_db.db
    for module in (billing, quota_policy, dispatcher):
        monkeypatch.setattr(module, "get_db", lambda: db)
    monkeypatch.setenv("MOVO_USAGE_BALANCE", "shadow")

    async def run():
        logs = db.token_usage_logs
        await logs.create_index("request_id", unique=True)
        await db.organizations.insert_many([
            dict(main_id="t", used_points=10, tier="free"),
            dict(main_id="own", used_points=50, tier="pro", is_own_model=True)])
        worker = dispatcher.TokenUsageDispatcher()
        boundary = datetime(2026, 12, 1)

        async def total(start):
            return await quota_policy.sum_usage("t", start_at=start, end_at=start+timedelta(days=1))

        assert await total(boundary) == 0
        records = [TokenUsageRecord(request_id=str(i), main_id="t", total_tokens=7,
                   created_at=boundary+timedelta(seconds=i-1)) for i in range(10)]
        for record in records:
            await worker.submit(record)
        original = type(logs).update_many
        async def crash(self, *args, **kwargs):
            if self.name == logs.name:
                raise RuntimeError("batch interrupted")
            return await original(self, *args, **kwargs)
        with patch.object(type(logs), "update_many", crash), pytest.raises(RuntimeError):
            await settle_batch(db, records)
        assert (await db.organizations.find_one({"main_id":"t"}))["used_points"] == 80
        for i in range(2):
            await worker.submit(TokenUsageRecord(request_id="own"+str(i), main_id="own", total_tokens=7))
        await asyncio.gather(worker.recover(), worker.recover())
        assert (await db.organizations.find_one({"main_id":"t"}))["used_points"] == 80
        assert (await db.organizations.find_one({"main_id":"own"}))["used_points"] == 50
        assert await logs.count_documents({"settlement_due":{"$exists":True}}) == 0
        assert await total(boundary) == 63
        monkeypatch.setenv("MOVO_USAGE_BALANCE", "read")
        assert await total(boundary) == 63
        assert await total(boundary-timedelta(days=1)) == 7
        assert await total(boundary) == 63
    real_mongo_db.run(run())
