"""Adaptive time-series buckets: hourly (24h), daily (7d/30d), and monthly (365d)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from app.services.execution_metrics import RUN_END, run_summary
from app.services.usage_rollup import MAX_QUERY_TIME_MS

HOUR_MS = 3_600_000


def _fmt_iso(value: datetime) -> str:
    dt = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


def _capability_count(bucket: dict[str, Any]) -> int:
    skills_cnt = sum(int(v.get("calls") or 0) for v in (bucket.get("skills") or {}).values())
    tools_cnt = sum(int(v.get("calls") or 0) for v in (bucket.get("tools") or {}).values())
    plugins_cnt = sum(int(v.get("calls") or 0) for v in (bucket.get("plugins") or {}).values())
    return skills_cnt + tools_cnt + plugins_cnt


def _serialize_point(
    label: str,
    b_start: datetime,
    b_end: datetime,
    users: set[str],
    sessions: set[str],
    calls: int,
    failed_calls: int,
    total_tokens: int,
    prompt_tokens: int,
    completion_tokens: int,
    capability_calls: int,
    run_counts: dict[str, int],
) -> dict[str, Any]:
    rs = run_summary([run_counts])
    return {
        "date": label,
        "bucketStart": _fmt_iso(b_start),
        "bucketEnd": _fmt_iso(b_end),
        "activeUsers": len(users),
        "sessions": len(sessions),
        **rs,
        "calls": calls,
        "failedCalls": failed_calls,
        "successRate": round(100.0 * (calls - failed_calls) / calls, 1) if calls > 0 else None,
        "totalTokens": total_tokens,
        "promptTokens": prompt_tokens,
        "completionTokens": completion_tokens,
        "capabilityCalls": capability_calls,
    }


def build_daily_time_series(curr_docs: list[dict[str, Any]], end: datetime) -> dict[str, Any]:
    count = len(curr_docs)
    start = end - timedelta(days=count)
    points = []
    for idx, row in enumerate(curr_docs):
        b_start = start + timedelta(days=idx)
        b_end = start + timedelta(days=idx + 1)
        points.append(
            _serialize_point(
                label=str(row["date"]),
                b_start=b_start,
                b_end=b_end,
                users=row["users"],
                sessions=row["sessions"],
                calls=int(row.get("calls") or 0),
                failed_calls=int(row.get("failed_calls") or 0),
                total_tokens=int(row.get("total_tokens") or 0),
                prompt_tokens=int(row.get("prompt_tokens") or 0),
                completion_tokens=int(row.get("completion_tokens") or 0),
                capability_calls=_capability_count(row),
                run_counts={k: int(row.get(k) or 0) for k in RUN_END},
            )
        )
    return {
        "granularity": "day",
        "windowStart": _fmt_iso(start),
        "windowEnd": _fmt_iso(end),
        "points": points,
    }


def build_monthly_time_series(curr_docs: list[dict[str, Any]], end: datetime) -> dict[str, Any]:
    count = len(curr_docs)
    start = end - timedelta(days=count)
    months: dict[str, dict[str, Any]] = {}
    for idx, row in enumerate(curr_docs):
        b_start = start + timedelta(days=idx)
        b_end = start + timedelta(days=idx + 1)
        # Group each 24h slice by the calendar month of its end timestamp in UTC.
        m_key = b_end.strftime("%Y-%m")
        m_bucket = months.get(m_key)
        if m_bucket is None:
            m_bucket = {
                "start": b_start,
                "end": b_end,
                "users": set(),
                "sessions": set(),
                "calls": 0,
                "failed_calls": 0,
                "total_tokens": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "capability_calls": 0,
                **dict.fromkeys(RUN_END, 0),
            }
            months[m_key] = m_bucket
        else:
            if b_start < m_bucket["start"]:
                m_bucket["start"] = b_start
            if b_end > m_bucket["end"]:
                m_bucket["end"] = b_end
        m_bucket["users"].update(row["users"])
        m_bucket["sessions"].update(row["sessions"])
        m_bucket["calls"] += int(row.get("calls") or 0)
        m_bucket["failed_calls"] += int(row.get("failed_calls") or 0)
        m_bucket["total_tokens"] += int(row.get("total_tokens") or 0)
        m_bucket["prompt_tokens"] += int(row.get("prompt_tokens") or 0)
        m_bucket["completion_tokens"] += int(row.get("completion_tokens") or 0)
        m_bucket["capability_calls"] += _capability_count(row)
        for k in RUN_END:
            m_bucket[k] += int(row.get(k) or 0)

    points = [
        _serialize_point(
            label=m_key,
            b_start=mb["start"],
            b_end=mb["end"],
            users=mb["users"],
            sessions=mb["sessions"],
            calls=mb["calls"],
            failed_calls=mb["failed_calls"],
            total_tokens=mb["total_tokens"],
            prompt_tokens=mb["prompt_tokens"],
            completion_tokens=mb["completion_tokens"],
            capability_calls=mb["capability_calls"],
            run_counts={k: mb[k] for k in RUN_END},
        )
        for m_key, mb in sorted(months.items(), key=lambda pair: pair[0])
    ]
    return {
        "granularity": "month",
        "windowStart": _fmt_iso(start),
        "windowEnd": _fmt_iso(end),
        "points": points,
    }


async def build_hourly_time_series(db: Any, main_id: str, end: datetime, hours: list) -> dict[str, Any]:
    start = end - timedelta(hours=24)
    buckets = [
        {
            "start": start + timedelta(hours=i),
            "end": start + timedelta(hours=i + 1),
            "users": set(),
            "sessions": set(),
            "calls": 0,
            "failed_calls": 0,
            "total_tokens": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "capability_calls": 0,
            **dict.fromkeys(RUN_END, 0),
        }
        for i in range(24)
    ]
    options = dict(allowDiskUse=False, maxTimeMS=MAX_QUERY_TIME_MS, batchSize=500)

    tok_pipeline = [
        {"$match": {"main_id": main_id, "created_at": {"$gte": start, "$lt": end}}},
        {
            "$group": {
                "_id": {"$floor": {"$divide": [{"$subtract": ["$created_at", start]}, HOUR_MS]}},
                "calls": {"$sum": 1},
                "failed_calls": {"$sum": {"$cond": [{"$eq": ["$status", "failed"]}, 1, 0]}},
                "total_tokens": {"$sum": {"$ifNull": ["$total_tokens", 0]}},
                "prompt_tokens": {"$sum": {"$ifNull": ["$prompt_tokens", 0]}},
                "completion_tokens": {"$sum": {"$ifNull": ["$completion_tokens", 0]}},
            }
        },
    ]
    async for row in db.token_usage_logs.aggregate(tok_pipeline, **options):
        idx = int(row["_id"])
        if 0 <= idx < 24:
            b = buckets[idx]
            b["calls"] += int(row.get("calls") or 0)
            b["failed_calls"] += int(row.get("failed_calls") or 0)
            b["total_tokens"] += int(row.get("total_tokens") or 0)
            b["prompt_tokens"] += int(row.get("prompt_tokens") or 0)
            b["completion_tokens"] += int(row.get("completion_tokens") or 0)

    for bucket, activity in zip(buckets, hours):
        bucket.update(activity)

    points = [
        _serialize_point(
            label=b["end"].strftime("%H:%M"),
            b_start=b["start"],
            b_end=b["end"],
            users=b["users"],
            sessions=b["sessions"],
            calls=b["calls"],
            failed_calls=b["failed_calls"],
            total_tokens=b["total_tokens"],
            prompt_tokens=b["prompt_tokens"],
            completion_tokens=b["completion_tokens"],
            capability_calls=b["capability_calls"],
            run_counts={k: b[k] for k in RUN_END},
        )
        for b in buckets
    ]
    return {
        "granularity": "hour",
        "windowStart": _fmt_iso(start),
        "windowEnd": _fmt_iso(end),
        "points": points,
    }
