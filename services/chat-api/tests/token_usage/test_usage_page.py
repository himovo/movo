import asyncio
from datetime import datetime
from unittest.mock import AsyncMock, patch

from app.token_usage import TokenUsageDispatcher, TokenUsageRecord
from app.token_usage.page import summarize


def test_history_crosses_old_limit():
    async def history():
        now = datetime.utcnow()
        for n in range(50001):
            yield {"_id": n, "total_tokens": 3, "calls": 2, "model_names": ["test"], "created_at": now}
    page, summary = asyncio.run(summarize(history(), 50000, 20))
    assert [row["_id"] for row in page] == [50000]
    assert summary["total_tokens"] == 150003
    assert summary["internal_calls"] == 100002
    assert summary["last_24h_calls"] == 50001


def test_orderly_shutdown_drains_accepted_usage():
    async def run():
        worker = TokenUsageDispatcher()
        with patch("app.token_usage.dispatcher.get_db"), patch(
            "app.token_usage.dispatcher.TokenUsageRepository.insert", new_callable=AsyncMock
        ) as insert, patch.object(worker, "recover", new_callable=AsyncMock), patch.object(
            worker, "_process", new_callable=AsyncMock
        ) as process:
            await worker.start()
            for n in range(50):
                assert await worker.submit(TokenUsageRecord(request_id=str(n), main_id="tenant", total_tokens=5))
            await worker.stop()
            assert insert.await_count == process.await_count == 50
    asyncio.run(run())


def test_tenant_scoped_chat_usage(real_mongo_db, monkeypatch):
    from app.services import token_usage_service as service
    from app.core import quota_policy as quota
    run, db = real_mongo_db.run, real_mongo_db.db
    monkeypatch.setattr(service, "get_db", lambda: db)
    monkeypatch.setattr(quota, "get_db", lambda: db)
    run(db.chat_sessions.insert_one({"main_id":"a","user_id":"one","_id":"session"}))
    run(db.token_usage_logs.insert_many([dict(main_id=tenant, session_id="session", user_id="one",
        user_request_id=str(i), request_id=str(i), created_at=datetime.utcnow(), total_tokens=7)
        for i, tenant in enumerate(["a"]*300 + ["b"])]))
    result = run(service.TokenUsageService().list_logs(user_id="one", main_id="a", offset=295))
    assert len(result["items"]) == 5 and result["total"] == 300
    assert result["summary"]["total_tokens"] == 2100
    run(db.user_quota_overrides.insert_one(dict(main_id="a", user_id="one", status="active", extra_tokens=100)))
    for value in ["0", "1"]:
        monkeypatch.setenv("MOVO_APPLY_QUOTA_OVERRIDES", value)
        assert run(quota.sum_active_overrides("a","one")) == int(value)*100


def test_usage_resolves_only_owned_kernel_history(real_mongo_db, monkeypatch):
    from app.services import token_usage_service as service
    run, db = real_mongo_db.run, real_mongo_db.db
    monkeypatch.setattr(service, "get_db", lambda: db)
    run(db.chat_sessions.insert_one(dict(main_id="a", user_id="one", _id="session")))
    run(db.agent_kernel_bindings.insert_many([
        dict(tenant_id=tenant, user_id=user, conversation_id=sid, kernel_session_id=key, current=False)
        for tenant, user, sid, key in [
            ("a", "one", "session", "dsh-old"), ("b", "one", "session", "dsh-tenant"),
            ("a", "two", "session", "dsh-other"), ("a", "one", "gone", "dsh-deleted"),
        ]
    ]))
    run(db.token_usage_logs.insert_many([
        dict(main_id="a", user_id="one", session_id=key, request_id=key, user_request_id=key,
             total_tokens=42, created_at=datetime.utcnow())
        for key in ["dsh-old", "dsh-other", "dsh-tenant", "dsh-deleted"]
    ]))
    result = run(service.TokenUsageService().list_logs(user_id="one", main_id="a"))
    assert result["total"] == 1 and result["summary"]["total_tokens"] == 42
