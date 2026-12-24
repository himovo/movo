from app.services.report_tool_names import register_tool, tool_kind
from app.services.usage_rollup_query import _aggregate_rollup_docs


def test_mixed_model_keeps_one_rank_and_splits_usage():
    rows = [{"model_id": "a", "stage_hint": stage, "calls": count, "total_tokens": count}
            for stage, count in [("vision", 1), ("dsh_agent_turn", 3)]]
    for models in (rows, rows[::-1]):
        out = _aggregate_rollup_docs([{"sessions": [], "run.completed": 0, "run.failed": 0, "run.cancelled": 0, "models": models}], ({}, {}), {"a": ["chat", "vision"]})
        assert len(out["models"]) == 1
        assert out["models"][0]["modality"] == "chat"
        assert [(m["modality"], m["calls"], m["totalTokens"]) for m in out["modalities"]] == [
            ("chat", 3, 3), ("vision", 1, 1)]


def test_shared_and_retired_tools():
    catalog = {}
    for server in ("a", "b"):
        register_tool(catalog, {"_id": server, "discovered_tools": [{"name": "weather"}]},
                      {"kind": "mcp", "displayName": server})
    assert catalog["weather"] == {"kind": "mcp"}
    assert {v["displayName"] for k, v in catalog.items() if k.startswith("askai_mcp_weather_")} == {"a", "b"}
    assert tool_kind("askai_mcp_weather_1234567890") == "mcp"
    assert tool_kind("askai_http_tool_abcdef1234") == "external"
    assert tool_kind("askai_mcp_weather") == "builtin"
    assert tool_kind("unknown") == "unknown"


def test_legacy_tool_identity_comes_from_matched_start():
    from datetime import datetime
    from app.services.history_metrics import history_rows

    events = [
        {"ts": 1000, "type": "item.started", "item_kind": "tool", "payload": {"callId": "1", "name": "a"}},
        {"ts": 1100, "type": "item.started", "item_kind": "tool", "payload": {"callId": "2", "name": "b"}},
        {"ts": 1200, "type": "item.failed", "item_kind": "tool", "payload": {"callId": "1"}},
    ]
    rows = list(history_rows({"message_id": "m", "execution_events": events}, datetime.min, datetime.max))
    assert len(rows) == 1
    assert rows[0]["last"]["name"] == "a"
    assert rows[0]["started"] == 1000
