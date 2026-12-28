"""Run Mongo cases on disposable servers, including MongoDB 4.0.28."""
import asyncio
import os
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
from motor.motor_asyncio import AsyncIOMotorClient

from app.services.analytics_snapshot import read_snapshot
from app.services.capability_analytics import _compute_capabilities
from app.services.execution_metrics import run_summary
from app.services.history_metrics import history_pipeline
from app.services.usage_rollup_query import _delta_pct, cache_metrics
from app.services import usage_rollup_query, capability_engines
from app.services.usage_rollup import token_pipeline


def test_cache_validation_uses_mongo_40_operators():
    end = datetime(2026, 3, 8)
    pipeline = token_pipeline("org", end - timedelta(days=1), end)
    assert "$isNumber" not in repr(pipeline)


def test_missing_measurements_are_not_successes():
    assert _delta_pct(100, 0) is None
    assert _delta_pct(0, 100) == -100
    assert cache_metrics(0, 0, 100)["cacheHitRate"] is None
    assert cache_metrics(0, 50, 100) == {"cacheCoverage": 50, "cacheHitRate": 0, "coveredPromptTokens": 50}
    assert run_summary([])["taskSuccessRate"] is None


@pytest.mark.skipif(not os.getenv("MOVO_TEST_MONGO_URI"), reason="Requires disposable MongoDB")
def test_real_report_windows(monkeypatch):
    async def check():
        client = AsyncIOMotorClient(os.environ["MOVO_TEST_MONGO_URI"], serverSelectionTimeoutMS=2000)
        db = client["report_test_" + uuid4().hex]
        try:
            await exercise(db, monkeypatch)
            await check_history_projection(db)
        finally:
            await client.drop_database(db.name)
            client.close()
    asyncio.run(check())


async def check_history_projection(db):
    end = datetime(2026, 3, 8)
    start = end - timedelta(days=1)
    events = [
        {"type": "run.started"},
        *[{"type": "item.delta", "payload": {"text": "unused"}}] * 2000,
        {"type": "item.started", "item_kind": "tool", "payload": {"name": "lookup", "args": "private"}},
        {"type": "item.failed", "item_kind": "tool", "payload": {"callId": "a", "result": "private"}},
        {"type": "item.completed", "payload": {"category": "skill", "skill_name": "review"}},
        {"type": "item.completed", "item_kind": "text"},
        {"type": "run.cancelled"},
    ]
    await db.chat_messages.insert_one({
        "main_id": "projection", "role": "assistant", "runtime_owner": "dsh", "created_at": start,
        "message_id": "m", "execution_events": events,
    })
    rows = await db.chat_messages.aggregate(history_pipeline("projection", start, end)).to_list(None)
    assert len(rows) == 1
    kept = rows[0]["execution_events"]
    assert [e["type"] for e in kept] == [
        "run.started", "item.started", "item.failed", "item.completed", "run.cancelled",
    ]
    assert kept[1]["payload"] == {"name": "lookup"}
    assert kept[2]["payload"] == {"callId": "a"}
    assert kept[3]["payload"]["skill_name"] == "review"


async def exercise(db, monkeypatch):
    end = datetime(2026, 3, 8, 3, 30)
    tenant = "org"
    async def snapshot(database, main_id, days):
        return await read_snapshot(database, main_id, end, max(30, 2 * days))

    monkeypatch.setattr(usage_rollup_query, "load_snapshot", snapshot)
    monkeypatch.setattr(capability_engines, "read_sandbox_status", lambda: {})
    seq = 0

    async def event(kind, msg="a", hours=1, item=None, payload=None, ts=1000, org=tenant):
        nonlocal seq
        seq += 1
        await db.kernel_event_projections.insert_one({
            "tenant_id": org, "conversation_id": "session", "message_id": msg, "user_id": "user",
            "type": kind, "created_at": end - timedelta(hours=hours), "ts": ts, "stream_seq": seq,
            "item_kind": item, "payload": payload or {}, "event_id": str(seq),
        })

    await event("run.started", hours=26)
    await event("run.failed")
    await event("run.completed")
    await event("run.failed", "b", hours=24)
    await event("run.cancelled", "c")
    await event("run.failed", "d", hours=25)
    await event("run.completed", "e", hours=0)
    await event("run.completed", "f", org="other")
    for scope in ("organization", "personal"):
        await event("item.completed", msg="c" if scope == "personal" else "a", item="activity", payload={
            "category": "skill", "skill_name": "same", "source_id": scope, "source_scope": scope,
        })
    tool = {"name": "run_code", "callId": "a"}
    await event("item.started", item="tool", payload=tool)
    await event("item.failed", item="tool", payload=tool, ts=1710)
    await event("item.completed", item="tool", payload={**tool, "callId": "b"})
    await event("item.started", item="tool", payload={**tool, "callId": "pending"})
    await event("item.completed", item="tool", payload={**tool, "callId": "p", "plugin_name": "demo"})
    for hours, cached in [(24, 50), (1, None), (25, 0), (0, 100)]:
        await db.token_usage_logs.insert_one({
            "main_id": tenant, "created_at": end - timedelta(hours=hours), "stage": "dsh_agent_turn",
            "model_id": str(hours), "model_name": "same", "total_tokens": 110,
            "prompt_tokens": 100, "completion_tokens": 10, "call_tools": ["run_code"],
            "response_payload": {"usage": {"prompt_cache_hit_tokens": cached}},
        })

    report = await _compute_capabilities(db, tenant, 1)
    summary = report["summary"]
    assert summary["tasks"] == 3 and summary["taskSuccessRate"] == 50
    assert summary["cancelledTasks"] == summary["failedTasks"] == 1
    assert summary["calls"] == 2 and summary["successRate"] == 100
    assert summary["totalTokens"] == sum(m["totalTokens"] for m in report["models"]) == 220
    assert len(report["models"]) == 2
    assert sum(b["totalTokens"] for b in report["usageBreakdown"]) == 220
    assert summary["cacheHitRate"] == summary["cacheCoverage"] == 50
    assert report["trend"][0]["taskSuccessRate"] is None
    assert report["trendTotals"]["7"]["sessions"] == 1
    assert report["trendTotals"]["7"]["activeUsers"] == 1
    assert report["trendTotals"]["7"]["taskSuccessRate"] == 33.33
    assert report["tools"]["invocations"] == 2 and report["plugins"]["invocations"] == 1
    assert report["tools"]["items"][0]["avgDurationMs"] == 710
    assert report["sandbox"]["successRate"] == 50
    assert len(report["skills"]["items"]) == 2
    assert {s["successRate"] for s in report["skills"]["items"]} == {100, None}
    for days in (7, 30):
        report = await _compute_capabilities(db, tenant, days)
        assert report["summary"]["sessions"] == report["summary"]["activeUsers"] == 1
        assert report["summary"]["tasks"] == 4
        assert report["summary"]["totalTokens"] == sum(d["totalTokens"] for d in report["trend"][-days:]) == 330
    from app.api.routes import dashboard
    from app.services.analytics_cache import clear_analytics_cache
    from app.services.analytics_indexes import ensure_indexes

    clear_analytics_cache()
    monkeypatch.setattr(dashboard, "get_db", lambda: db)
    monkeypatch.setattr(capability_engines, "read_sandbox_status", lambda: {"enabled": True, "healthy": False})
    full = await dashboard.overview(1, {"main_id": tenant}, "en-US")
    assert full["health"]["status"] == "critical"
    assert full["metrics"]["tokens24h"] == full["insights"]["windowSummary"]["totalTokens"] == 220
    assert full["insights"]["rankings"]["failures"][0]["name"] == "run_code"
    assert "costsByCurrency" in full["insights"]["windowSummary"]
    limited = await dashboard.overview(1, {"main_id": tenant, "token_audit_grants": ["statistics"]}, "en-US")
    assert "costs24hByCurrency" not in limited["metrics"]
    assert "costsByCurrency" not in limited["insights"]["windowSummary"]
    assert "costsByCurrency" not in limited["insights"]["rankings"]["models"][0]
    assert limited["recentActivity"] == []
    clear_analytics_cache()
    assert set(await db.list_collection_names()) == {"kernel_event_projections", "token_usage_logs"}
    await db.token_usage_logs.insert_many([
        {"main_id": "coverage", "created_at": end - timedelta(hours=1),
         "prompt_tokens": 100, "total_tokens": 100,
         "response_payload": {"usage": {"prompt_tokens_details": {"cached_tokens": value}}}}
        for value in (0, 50, "50", None, -1, 101, True)
    ])
    coverage = (await _compute_capabilities(db, "coverage", 1))["summary"]
    assert coverage["coveredPromptTokens"] == 200
    assert coverage["cacheHitRate"] == 25

    at = end - timedelta(hours=1)
    ts = int((at - datetime(1970, 1, 1)).total_seconds() * 1000)
    for mid in ("a", "legacy"):
        await db.chat_messages.insert_one({
            "main_id": tenant, "runtime_owner": "dsh", "role": "assistant", "session_id": "session",
            "message_id": mid, "created_at": at,
            "execution_events": [
                {"type": "run.failed", "ts": ts},
                {"type": "item.failed", "item_kind": "tool", "ts": ts, "payload": tool},
            ],
        })
    await db.end_user_sessions.insert_one({"main_id": tenant, "user_id": "user",
                                           "created_at": at, "client_type": "mobile_web", "client_os": "iOS"})
    await db.agent_kernel_bindings.insert_one({"tenant_id": tenant, "updated_at": at,
                                               "conversation_id": "idle", "execution_location": "server"})
    await db.media_usage.insert_many([
        dict(main_id=org, created_at=end - timedelta(hours=hours), model_id="v1", model="video",
             kind="video", resolution="720P", unit="second", currency="USD", inputs=0, outputs=5, cost=cost)
        for org, hours, cost in [(tenant, 24, 1), (tenant, 1, None), (tenant, 0, 2),
                                 (tenant, 25, 2), ("other", 1, 2)]
    ])
    merged = await _compute_capabilities(db, tenant, 1)
    assert merged["mediaUsage"] == [
        dict(modelId="v1", model="video", kind="video", resolution="720P", unit="second",
             currency="USD", inputs=0, outputs=10, cost=1, count=2, unpriced=1)
    ]
    assert merged["summary"]["tasks"] == 4 and merged["summary"]["failedTasks"] == 2
    assert merged["tools"]["invocations"] == 3
    assert sum(p["tasks"] for p in merged["timeSeries"]["points"]) == 4
    assert merged["clients"]["totalChannelSessions"] == 1
    assert merged["clients"]["channels"][0]["key"] == "unknown"
    assert merged["clients"]["loginChannels"][0]["key"] == "mobile_web"
    await ensure_indexes(db)
    await ensure_indexes(db)
    assert len(await db.kernel_event_projections.index_information()) == 2


def test_failed_snapshots_back_off_without_fabricating_data(monkeypatch):
    from fastapi import HTTPException
    from pymongo.errors import ExecutionTimeout
    from app.services import analytics_snapshot
    from app.services.analytics_cache import clear_analytics_cache

    calls = 0

    async def timeout(*args):
        nonlocal calls
        calls += 1
        raise ExecutionTimeout("test")

    async def check():
        for _ in range(3):
            with pytest.raises(HTTPException) as exc:
                await analytics_snapshot.load_snapshot(None, "timeout", 7)
            assert exc.value.status_code == 503

    clear_analytics_cache()
    monkeypatch.setattr(analytics_snapshot, "read_snapshot", timeout)
    asyncio.run(check())
    assert calls == 1
    clear_analytics_cache()


def test_explicit_os_wins_when_channel_missing():
    from app.services.client_metrics import client_metrics
    result = client_metrics({}, [], [{"client_os": "iOS", "user_agent": "Linux Android"}], [])
    assert result["operatingSystems"][0]["key"] == "iOS"
    assert result["loginChannels"][0]["key"] == "mobile_web"
