"""Reduce adjacent rolling windows over a shared, read-only snapshot."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from app.repositories.directory_repository import USER_ORG_REL_COLLECTION
from app.repositories.model_repository import INSTANCE_COLLECTION
from app.services.model_pricing import calculate_cost, load_model_prices, serialize_costs
from app.services.usage_rollup import classify_model_modality
from app.services.execution_metrics import merge_activity, merge_user_runs, run_summary
from app.services.analytics_snapshot import load_snapshot
from app.services.time_series_buckets import (
    build_daily_time_series,
    build_hourly_time_series,
    build_monthly_time_series,
)


def _delta_pct(current: float | int, previous: float | int) -> float | None:
    prev = float(previous or 0)
    curr = float(current or 0)
    if prev <= 0:
        return None
    return round(((curr - prev) / prev) * 100.0, 1)


def _fmt_iso(value: Any) -> str | None:
    if not isinstance(value, datetime):
        return None
    dt = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


def cache_metrics(cached: int, covered: int, prompt: int) -> dict:
    return {
        "coveredPromptTokens": covered,
        "cacheHitRate": round(100 * cached / covered, 1) if covered else None,
        "cacheCoverage": round(100 * covered / prompt, 1) if prompt else None,
    }


def _aggregate_rollup_docs(docs: list[dict[str, Any]], prices: Any, model_caps: dict[str, list[str]]) -> dict[str, Any]:
    calls = failed = total_tok = prompt_tok = comp_tok = cached_tok = dur_sum = timed = unpriced = covered = 0
    sessions = set()
    costs = {"CNY": Decimal(0), "USD": Decimal(0)}
    priced_calls = {"CNY": 0, "USD": 0}
    users: set[str] = set()
    last_at: datetime | None = None
    models_map: dict[str, dict[str, Any]] = {}
    stages_map: dict[str, dict[str, int]] = {}

    for doc in docs:
        calls += int(doc.get("calls") or 0)
        sessions.update(doc["sessions"])
        covered += doc.get("covered_tokens", 0)
        failed += int(doc.get("failed_calls") or 0)
        total_tok += int(doc.get("total_tokens") or 0)
        prompt_tok += int(doc.get("prompt_tokens") or 0)
        comp_tok += int(doc.get("completion_tokens") or 0)
        cached_tok += int(doc.get("cached_tokens") or 0)
        dur_sum += int(doc.get("duration_sum") or 0)
        timed += int(doc.get("timed_calls") or 0)
        for uid in doc.get("users") or []:
            if uid:
                users.add(str(uid))
        row_last = doc.get("last_called_at")
        if isinstance(row_last, datetime) and (last_at is None or row_last > last_at):
            last_at = row_last

        for s_key, s_val in (doc.get("stages") or {}).items():
            target = stages_map.setdefault(s_key, {"calls": 0, "failedCalls": 0, "totalTokens": 0})
            target["calls"] += int(s_val.get("calls") or 0)
            target["failedCalls"] += int(s_val.get("failed_calls") or 0)
            target["totalTokens"] += int(s_val.get("total_tokens") or 0)

        for m in doc.get("models") or []:
            m_id = str(m.get("model_id") or "")
            m_name = str(m.get("model_name") or "unknown")
            key = m_id or m_name
            entry = models_map.get(key)
            if entry is None:
                entry = {
                    "modelId": m_id,
                    "modelName": m_name,
                    "by_mode": {},
                    "calls": 0,
                    "failedCalls": 0,
                    "totalTokens": 0,
                    "promptTokens": 0,
                    "completionTokens": 0,
                    "cachedTokens": 0,
                    "covered": 0,
                    "durationSum": 0,
                    "timedCalls": 0,
                    "costs": {"CNY": Decimal(0), "USD": Decimal(0)},
                    "pricedCalls": {"CNY": 0, "USD": 0},
                    "unpricedCalls": 0,
                }
                models_map[key] = entry
            c = int(m.get("calls") or 0)
            caps = model_caps.get(m_id) or model_caps.get(m_name) or []
            mode = classify_model_modality(str(m.get("stage_hint") or ""), caps)
            part = entry["by_mode"].setdefault(mode, {"calls": 0, "totalTokens": 0})
            part["calls"] += c
            part["totalTokens"] += int(m.get("total_tokens") or 0)
            p_t = int(m.get("prompt_tokens") or 0)
            c_t = int(m.get("completion_tokens") or 0)
            entry["calls"] += c
            entry["failedCalls"] += int(m.get("failed_calls") or 0)
            entry["totalTokens"] += int(m.get("total_tokens") or 0)
            entry["promptTokens"] += p_t
            entry["completionTokens"] += c_t
            entry["cachedTokens"] += int(m.get("cached_tokens") or 0)
            entry["covered"] += m.get("covered_tokens", 0)
            entry["durationSum"] += int(m.get("duration_sum") or 0)
            entry["timedCalls"] += int(m.get("timed_calls") or 0)
            cost_res = calculate_cost({"model_id": m_id, "model_name": m_name, "prompt_tokens": p_t, "completion_tokens": c_t, "total_tokens": m.get("total_tokens")}, prices)
            if cost_res is None:
                unpriced += c
                entry["unpricedCalls"] += c
            else:
                costs[cost_res[0]] += cost_res[1]
                priced_calls[cost_res[0]] += c
                entry["costs"][cost_res[0]] += cost_res[1]
                entry["pricedCalls"][cost_res[0]] += c

    modes = {}
    models_list = []
    for item in models_map.values():
        for mode, part in item["by_mode"].items():
            total = modes.setdefault(mode, {"modality": mode, "models": 0, "calls": 0, "totalTokens": 0})
            total["models"] += 1
            total["calls"] += part["calls"]
            total["totalTokens"] += part["totalTokens"]
        primary = max(item["by_mode"], key=lambda k: (item["by_mode"][k]["calls"], item["by_mode"][k]["totalTokens"], k))
        m_calls = item["calls"]
        m_failed = item["failedCalls"]
        m_timed = item["timedCalls"]
        models_list.append({
            "modelId": item["modelId"],
            "modelName": item["modelName"],
            "modality": primary,
            "calls": m_calls,
            "failedCalls": m_failed,
            "successRate": round(((m_calls - m_failed) / m_calls) * 100, 1) if m_calls else 100.0,
            "totalTokens": item["totalTokens"],
            "promptTokens": item["promptTokens"],
            "completionTokens": item["completionTokens"],
            "cachedTokens": item["cachedTokens"],
            **cache_metrics(item["cachedTokens"], item["covered"], item["promptTokens"]),
            "avgDurationMs": int(item["durationSum"] / m_timed) if m_timed else 0,
            "tokenShare": round((item["totalTokens"] / total_tok) * 100, 1) if total_tok > 0 else 0.0,
            "costsByCurrency": serialize_costs(item["costs"]),
            "pricedCallsByCurrency": item["pricedCalls"],
            "unpricedCalls": item["unpricedCalls"],
        })
    models_list.sort(key=lambda x: (x["totalTokens"], x["calls"]), reverse=True)

    return {
        "calls": calls,
        "sessions": len(sessions),
        **run_summary(docs),
        "failedCalls": failed,
        "totalTokens": total_tok,
        "promptTokens": prompt_tok,
        "completionTokens": comp_tok,
        "cachedTokens": cached_tok,
        **cache_metrics(cached_tok, covered, prompt_tok),
        "activeUsers": len(users),
        "userIds": users,
        "avgDurationMs": int(dur_sum / timed) if timed else 0,
        "successRate": round(((calls - failed) / calls) * 100, 2) if calls else None,
        "costsByCurrency": serialize_costs(costs),
        "pricedCallsByCurrency": priced_calls,
        "unpricedCalls": unpriced,
        "lastCalledAt": _fmt_iso(last_at),
        "models": models_list,
        "modalities": sorted(modes.values(), key=lambda v: (-v["totalTokens"], v["modality"])),
        "stages": stages_map,
    }


async def query_usage_window(db: Any, main_id: str, days: int, *, snapshot_days: int | None = None) -> dict[str, Any]:
    raw_days = int(days or 7)
    safe_days = 1 if raw_days <= 1 else (7 if raw_days <= 7 else (30 if raw_days <= 30 else 365))
    now, rows = await load_snapshot(db, main_id, max(safe_days, snapshot_days or 0))
    prices = await load_model_prices(db, main_id)
    inst_rows = await db[INSTANCE_COLLECTION].find(
        {"main_id": main_id}, {"model_name": 1, "capabilities": 1, "health_status": 1, "status": 1}
    ).max_time_ms(3000).to_list(length=None)
    model_caps: dict[str, list[str]] = {}
    model_health: dict[str, str] = {}
    for inst in inst_rows:
        caps = list(inst.get("capabilities") or [])
        m_id = str(inst.get("_id") or "")
        m_name = str(inst.get("model_name") or "")
        if m_id:
            model_caps[m_id] = caps
            model_health[m_id] = str(inst.get("health_status") or inst.get("status") or "active")
        if m_name:
            model_caps[m_name] = caps
            model_health[m_name] = str(inst.get("health_status") or inst.get("status") or "active")

    curr_docs = rows[-safe_days:]
    prev_docs = [] if safe_days >= 365 else rows[-2 * safe_days:-safe_days]
    agg = _aggregate_rollup_docs(curr_docs, prices, model_caps)
    prev_agg = _aggregate_rollup_docs(prev_docs, prices, model_caps)
    if safe_days == 1:
        time_series = await build_hourly_time_series(db, main_id, now, rows[-1]["hours"])
    elif safe_days >= 365:
        time_series = build_monthly_time_series(curr_docs, now)
    else:
        time_series = build_daily_time_series(curr_docs, now)
    trend = [{
        "date": row["date"], "calls": row.get("calls", 0), "sessions": len(row["sessions"]),
        "failedCalls": row.get("failed_calls", 0), "activeUsers": len(row["users"]),
        "totalTokens": row.get("total_tokens", 0), "promptTokens": row.get("prompt_tokens", 0),
        "completionTokens": row.get("completion_tokens", 0), **run_summary([row]),
        "successRate": round(100 * (1 - row["failed_calls"] / row["calls"]), 1) if row.get("calls") else None,
    } for row in rows[-30:]]
    totals = {
        str(n): {
            "activeUsers": len(set().union(*(day["users"] for day in rows[-n:]))),
            "sessions": len(set().union(*(day["sessions"] for day in rows[-n:]))),
            **run_summary(rows[-n:]),
        } for n in (7, 30)
    }

    active_depts = 0
    if agg["userIds"]:
        depts = await db[USER_ORG_REL_COLLECTION].distinct(
            "org_id", {"main_id": main_id, "user_id": {"$in": list(agg["userIds"])}}
        )
        active_depts = len([x for x in depts if str(x or "").strip()])
    agg.pop("userIds", None)
    prev_agg.pop("userIds", None)

    for m in agg["models"]:
        m["healthStatus"] = model_health.get(m["modelId"] or m["modelName"], "unknown")

    stage_order = ("conversation", "knowledge_wiki", "knowledge_graph", "knowledge_index", "agent_reasoning", "system_probe", "background_other")
    breakdown = []
    for key in stage_order:
        s = agg["stages"].get(key)
        if not s and key == "background_other":
            continue
        tok = int((s or {}).get("totalTokens") or 0)
        c = int((s or {}).get("calls") or 0)
        if c == 0 and tok == 0 and key in {"system_probe", "background_other"}:
            continue
        breakdown.append({
            "key": key,
            "calls": c,
            "totalTokens": tok,
            "tokenShare": round((tok / agg["totalTokens"]) * 100, 1) if agg["totalTokens"] > 0 else 0.0,
        })

    task_rate, old_rate = agg["taskSuccessRate"], prev_agg["taskSuccessRate"]
    sr_curr = agg["successRate"]
    sr_prev = prev_agg["successRate"]
    sr_delta_pp = round(float(sr_curr) - float(sr_prev), 1) if sr_curr is not None and sr_prev is not None else None

    return {
        "periodDays": safe_days,
        "trendTotals": totals,
        "end": now,
        "summary": {
            "windowStart": _fmt_iso(now - timedelta(days=safe_days)), "windowEnd": _fmt_iso(now),
            "coveredPromptTokens": agg["coveredPromptTokens"],
            "cacheCoverage": agg["cacheCoverage"],
            **run_summary(curr_docs),
            "taskSuccessRateDeltaPp": round(task_rate - old_rate, 1) if task_rate is not None and old_rate is not None else None,
            "calls": agg["calls"],
            "callsDeltaPct": _delta_pct(agg["calls"], prev_agg["calls"]),
            "sessions": agg["sessions"],
            "sessionsDeltaPct": _delta_pct(agg["sessions"], prev_agg["sessions"]),
            "failedCalls": agg["failedCalls"],
            "totalTokens": agg["totalTokens"],
            "tokensDeltaPct": _delta_pct(agg["totalTokens"], prev_agg["totalTokens"]),
            "promptTokens": agg["promptTokens"],
            "completionTokens": agg["completionTokens"],
            "cachedTokens": agg["cachedTokens"],
            "cacheHitRate": agg["cacheHitRate"],
            "activeUsers": agg["activeUsers"],
            "usersDeltaPct": _delta_pct(agg["activeUsers"], prev_agg["activeUsers"]),
            "activeDepartments": active_depts,
            "successRate": sr_curr,
            "successRateDeltaPp": sr_delta_pp,
            "avgDurationMs": agg["avgDurationMs"],
            "costsByCurrency": agg["costsByCurrency"],
            "pricedCallsByCurrency": agg["pricedCallsByCurrency"],
            "unpricedCalls": agg["unpricedCalls"],
            "lastCalledAt": agg["lastCalledAt"],
        },
        "trend": trend,
        "timeSeries": time_series,
        "usageBreakdown": breakdown,
        "models": agg["models"],
        "modalities": agg["modalities"],
        "userRuns": merge_user_runs(curr_docs),
        "sessionIds": set().union(*(day["sessions"] for day in curr_docs)),
        "activity": {k: merge_activity(curr_docs, k) for k in ("skills", "tools", "plugins")},
    }
