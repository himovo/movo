from __future__ import annotations

import asyncio
from types import SimpleNamespace

from app.product.extensions import community_extension
from app.services import capability_analytics, dashboard_insights
from app.services.analytics_cache import cached_compute, clear_analytics_cache
from app.services.community_operations import collect_community_operations
from app.services.time_series_buckets import build_daily_time_series, build_monthly_time_series
from app.services.usage_rollup import classify_model_modality, classify_stage_bucket


def test_stage_bucket_classification_partitions_movo_workloads() -> None:
    assert classify_stage_bucket("dsh_agent_turn", "") == "conversation"
    assert classify_stage_bucket("vision", "req-123") == "conversation"
    assert classify_stage_bucket("knowledge_wiki", "") == "knowledge_wiki"
    assert classify_stage_bucket("knowledge_graph", "") == "knowledge_graph"
    assert classify_stage_bucket("knowledge_embedding", "") == "knowledge_index"
    assert classify_stage_bucket("knowledge_rerank", "") == "knowledge_index"
    assert classify_stage_bucket("memory", "") == "agent_reasoning"
    assert classify_stage_bucket("model_connectivity_test", "") == "system_probe"


def test_model_modality_classification_respects_stage_and_capabilities() -> None:
    assert classify_model_modality("knowledge_embedding", []) == "embedding"
    assert classify_model_modality("knowledge_rerank", []) == "rerank"
    assert classify_model_modality("dsh_agent_turn", ["vision"]) == "vision"
    assert classify_model_modality("", ["image_generation"]) == "image"
    assert classify_model_modality("dsh_agent_turn", ["chat"]) == "chat"


def test_single_flight_ttl_cache_prevents_concurrent_stampede() -> None:
    clear_analytics_cache()
    invocations = 0

    async def slow_loader() -> dict[str, int]:
        nonlocal invocations
        invocations += 1
        await asyncio.sleep(0.02)
        return {"calls": 42}

    async def run() -> list[dict[str, int]]:
        return list(
            await asyncio.gather(
                cached_compute("tenant:7", 30.0, slow_loader),
                cached_compute("tenant:7", 30.0, slow_loader),
                cached_compute("tenant:7", 30.0, slow_loader),
            )
        )

    results = asyncio.run(run())
    assert invocations == 1
    assert results == [{"calls": 42}, {"calls": 42}, {"calls": 42}]
    clear_analytics_cache()


def test_capability_analytics_uses_extension_reader_and_redacts_cost(monkeypatch) -> None:
    sample_payload = {
        "periodDays": 7,
        "summary": {
            "calls": 12,
            "totalTokens": 5000,
            "costsByCurrency": {"CNY": 1.25, "USD": 0.0},
            "pricedCallsByCurrency": {"CNY": 12, "USD": 0},
        },
        "trend": [],
        "usageBreakdown": [],
        "modalities": [],
        "mediaUsage": [
            dict(modelId="v1", model="video", kind="video", resolution="720P", count=1,
                 inputs=0, outputs=5, cost=1, unpriced=0, currency=currency, unit="second")
            for currency in ("USD", "CNY")
        ],
        "models": [
            {
                "modelId": "m1",
                "modelName": "deepseek-v4-flash",
                "modality": "chat",
                "calls": 12,
                "totalTokens": 5000,
                "costsByCurrency": {"CNY": 1.25, "USD": 0.0},
                "pricedCallsByCurrency": {"CNY": 12, "USD": 0},
            }
        ],
        "skills": {"total": 2, "enabled": 2, "workflow": 1, "writingStyle": 0, "invocations": 4, "activeCount": 1, "items": []},
        "tools": {"configuredTotal": 3, "active": 3, "mcpServers": 1, "failedHealth": 0, "untested": 0, "invocations": 5, "items": []},
        "plugins": {"installedTotal": 1, "enabled": 1, "invocations": 2, "items": []},
        "knowledge": {},
        "sandbox": {},
    }

    async def fake_reader(_db, _tenant, days):
        assert days == 7
        return sample_payload

    monkeypatch.setattr(
        capability_analytics,
        "get_admin_product_extension",
        lambda: SimpleNamespace(capability_analytics_reader=fake_reader),
    )

    redacted = asyncio.run(capability_analytics.load_capability_analytics(None, "org-1", 7, show_cost=False))
    assert redacted["mediaUsage"] == [
        dict(modelId="v1", model="video", kind="video", resolution="720P", count=2, inputs=0, outputs=10)
    ]
    assert redacted["permissions"]["cost"] is False
    assert "costsByCurrency" not in redacted["summary"]
    assert "costsByCurrency" not in redacted["models"][0]

    visible = asyncio.run(capability_analytics.load_capability_analytics(None, "org-1", 7, show_cost=True))
    assert [row["currency"] for row in visible["mediaUsage"]] == ["USD", "CNY"]
    assert visible["mediaUsage"][0]["cost"] == 1
    assert visible["permissions"]["cost"] is True
    assert visible["summary"]["costsByCurrency"]["CNY"] == 1.25
    assert visible["models"][0]["costsByCurrency"]["CNY"] == 1.25


def test_community_extension_leaves_capability_reader_unset() -> None:
    ext = community_extension()
    assert ext.edition == "community"
    assert ext.capability_analytics_reader is None


def test_dashboard_graded_alerts_classifies_critical_warning_and_notice() -> None:
    assets = {
        "models": {"total": 3, "active": 2, "failedHealth": 1},
        "tools": {"total": 5, "active": 4, "mcp": 2, "failed": 2, "untested": 1},
        "skills": {"total": 4, "enabled": 0},
    }
    cap = {
        "summary": {"failedCalls": 3, "unpricedCalls": 7},
        "knowledge": {
            "documents": {"failed": 2},
            "wiki": {"failedJobs": 1},
            "graph": {"failedJobs": 0},
        },
        "sandbox": {"enabled": True, "healthy": False, "skillFailed": 1},
    }
    alerts = dashboard_insights._build_graded_alerts(assets, cap)
    by_code = {a["code"]: a for a in alerts}
    assert by_code["modelFailed"]["severity"] == "critical"
    assert by_code["toolFailed"]["severity"] == "critical"
    assert by_code["sandboxOffline"]["severity"] == "critical"
    assert by_code["docFailed"]["severity"] == "warning"
    assert by_code["wikiGraphFailed"]["severity"] == "warning"
    assert by_code["failedCalls"]["severity"] == "warning"
    assert by_code["skillBuildFailed"]["severity"] == "warning"
    assert by_code["toolUntested"]["severity"] == "notice"
    assert by_code["noSkillsEnabled"]["severity"] == "notice"
    assert by_code["unpricedCalls"]["severity"] == "notice"


class _MemCursor:
    def __init__(self, rows):
        self._rows = list(rows)

    def max_time_ms(self, _ms):
        return self

    async def to_list(self, length=None):
        return self._rows[:length] if length else list(self._rows)


class _MemCol:
    def __init__(self, docs=None, agg_rows=None):
        self._docs = docs or []
        self._agg_rows = agg_rows or []

    def find(self, *_args, **_kwargs):
        return _MemCursor(self._docs)

    def aggregate(self, *_args, **_kwargs):
        return _MemCursor(self._agg_rows)


def test_community_operations_prevents_multi_dept_double_counting_and_tracks_os_coverage() -> None:
    from datetime import datetime, timedelta

    now = datetime(2026, 12, 24, 6, 0, 0)
    since = now - timedelta(days=7)

    class _FakeDb:
        def __init__(self):
            self.token_usage_logs = _MemCol(
                agg_rows=[
                    {"_id": "u1", "calls": 10, "total_tokens": 600},
                    {"_id": "u2", "calls": 5, "total_tokens": 300},
                    {"_id": "", "calls": 2, "total_tokens": 100},
                ]
            )
            self.agent_kernel_bindings = _MemCol(
                docs=[
                    {"conversation_id": "c1", "user_id": "u1", "execution_location": "server"},
                    {"conversation_id": "c2", "user_id": "u1", "execution_location": "desktop"},
                    {"conversation_id": "c3", "user_id": "u2", "execution_location": "desktop"},
                ]
            )
            self.end_user_sessions = _MemCol(
                docs=[
                    {"user_id": "u1", "client_type": "web", "client_os": "Windows"},
                    {"user_id": "u2", "client_type": "desktop", "client_os": "macOS"},
                    {"user_id": "u2"},
                ]
            )
            self.connector_bot_conversations = _MemCol(docs=[])
            self._cols = {
                "end_users": _MemCol(
                    docs=[
                        {"_id": "u1", "name": "Alice", "status": "active", "primary_org_id": "d1"},
                        {"_id": "u2", "name": "Bob", "status": "active", "primary_org_id": "d2"},
                        {"_id": "u3", "name": "Carol", "status": "active", "primary_org_id": "d2"},
                    ]
                ),
                "org_units": _MemCol(docs=[{"_id": "d1", "name": "R&D"}, {"_id": "d2", "name": "Product"}]),
                "end_user_org_relations": _MemCol(
                    docs=[
                        {"user_id": "u1", "org_id": "d1", "is_primary": True},
                        {"user_id": "u1", "org_id": "d2", "is_primary": False},
                        {"user_id": "u2", "org_id": "d2", "is_primary": True},
                        {"user_id": "u3", "org_id": "d2", "is_primary": True},
                    ]
                ),
            }

        def __getitem__(self, key: str):
            return self._cols[key]

    user_runs = {
        "u1": {"sessions": {"c1", "c2"}, "tasks": 4, "completed": 4, "failed": 0},
        "u2": {"sessions": {"c3"}, "tasks": 2, "completed": 2, "failed": 0},
    }
    adoption, clients = asyncio.run(
        collect_community_operations(_FakeDb(), "org-1", since, now, user_runs, 1000)
    )
    assert adoption["enabledUsers"] == 3
    assert adoption["directoryActiveUsers"] == 2
    assert adoption["penetrationRate"] == 66.7
    assert adoption["activeDepartments"] == 2

    # Multi-department member u1 counts in Product active headcount (2/3),
    # while additive token volume partitions strictly by primary department (600 + 300 + 100 == 1000).
    by_dept = {d["departmentId"]: d for d in adoption["departments"]}
    assert by_dept["d1"]["activeUsers"] == 1 and by_dept["d1"]["totalTokens"] == 600
    assert by_dept["d2"]["activeUsers"] == 2 and by_dept["d2"]["memberCount"] == 3
    assert by_dept["d2"]["totalTokens"] == 300
    dept_token_sum = sum(d["totalTokens"] for d in adoption["departments"])
    assert dept_token_sum + adoption["backgroundUsage"]["totalTokens"] == 1000

    ch_by_key = {c["key"]: c for c in clients["channels"]}
    assert ch_by_key["desktop"]["sessions"] == 2
    assert ch_by_key["server"]["sessions"] == 1
    assert clients["totalChannelSessions"] == 3
    assert clients["osTelemetry"]["identifiedActiveUsers"] == 2
    assert clients["osTelemetry"]["recordedSessions"] == 2
    assert clients["osTelemetry"]["unrecordedSessions"] == 1
    assert clients["osTelemetry"]["coveragePct"] == 66.7

    user_runs["u3"] = {"sessions": {"c3"}, "tasks": 1, "completed": 1, "failed": 0}
    shared, _ = asyncio.run(collect_community_operations(_FakeDb(), "org-1", since, now, user_runs, 1000))
    product = next(d for d in shared["departments"] if d["departmentId"] == "d2")
    assert (product["sessions"], product["tasks"]) == (1, 3)


def test_adaptive_time_series_preserves_daily_and_monthly_sums_and_deduplicates_users() -> None:
    from datetime import datetime, timedelta

    end = datetime(2026, 12, 24, 8, 0, 0)
    rows = []
    for i in range(60):
        d = (end - timedelta(days=59 - i)).date().isoformat()
        rows.append(
            {
                "date": d,
                "users": {"u1", "u2"} if i % 10 == 0 else set(),
                "sessions": {f"s-{i // 30}"} if i % 10 == 0 else set(),
                "calls": 2,
                "failed_calls": 0,
                "total_tokens": 100,
                "prompt_tokens": 80,
                "completion_tokens": 20,
                "skills": {},
                "tools": {"t1": {"calls": 1}},
                "plugins": {},
                "run.completed": 1 if i % 5 == 0 else 0,
                "run.failed": 0,
                "run.cancelled": 0,
            }
        )

    daily = build_daily_time_series(rows[-7:], end)
    assert daily["granularity"] == "day"
    assert len(daily["points"]) == 7
    assert sum(p["totalTokens"] for p in daily["points"]) == 700
    assert sum(p["capabilityCalls"] for p in daily["points"]) == 7

    monthly = build_monthly_time_series(rows, end)
    assert monthly["granularity"] == "month"
    assert sum(p["totalTokens"] for p in monthly["points"]) == 6000
    assert sum(p["calls"] for p in monthly["points"]) == 120
    # Same users active multiple days inside one month must deduplicate to 2, not 6.
    assert all(p["activeUsers"] <= 2 for p in monthly["points"])


def test_media_timeout_is_distinct_from_empty_usage():
    from datetime import datetime, timedelta
    from unittest.mock import Mock

    from pymongo.errors import ExecutionTimeout

    from app.services.media_analytics import collect_media_usage, visible_media_usage

    collection = Mock()
    collection.aggregate.side_effect = ExecutionTimeout("timeout")
    end = datetime(2026, 1, 2)
    rows = asyncio.run(collect_media_usage({"media_usage": collection}, "org", end - timedelta(days=1), end))
    for show_cost in (False, True):
        assert visible_media_usage(rows, show_cost) is None
        assert visible_media_usage([], show_cost) == []
