"""Unified capability and model analytics facade with product-extension hook and TTL cache."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from typing import Any

from app.product.extensions import get_admin_product_extension
from app.services.analytics_cache import cached_compute
from app.services.capability_engines import (
    collect_knowledge_and_sandbox_metrics,
    collect_plugins_metrics,
    collect_skills_metrics,
    collect_tools_and_mcp_metrics,
)
from app.services.community_operations import collect_community_operations
from app.services.media_analytics import collect_media_usage, visible_media_usage
from app.services.token_audit import visible_summary
from app.services.usage_rollup_query import query_usage_window

CACHE_TTL_SECONDS = 30.0


def _strip_model_costs(models: list[dict[str, Any]], show_cost: bool) -> list[dict[str, Any]]:
    if show_cost:
        return models
    cleaned = []
    for item in models:
        cleaned.append({k: v for k, v in item.items() if "cost" not in k.lower() and "priced" not in k.lower()})
    return cleaned


def _normalize_days(days: int) -> int:
    return 1 if days <= 1 else (7 if days <= 7 else (30 if days <= 30 else 365))


async def _compute_capabilities(db: Any, main_id: str, days: int) -> dict[str, Any]:
    safe_days = _normalize_days(days)
    usage = await query_usage_window(db, main_id, safe_days)
    since = usage["end"] - timedelta(days=safe_days)
    stages_map = {item["key"]: item for item in usage["usageBreakdown"]}

    media, skills, tools, plugins, (knowledge, sandbox), (adoption, clients) = await asyncio.gather(
        collect_media_usage(db, main_id, since, usage["end"]),
        collect_skills_metrics(db, main_id, usage["activity"]["skills"]),
        collect_tools_and_mcp_metrics(db, main_id, usage["activity"]["tools"]),
        collect_plugins_metrics(db, main_id, usage["activity"]["plugins"]),
        collect_knowledge_and_sandbox_metrics(
            db, main_id, since, usage["end"], stages_map, usage["activity"]["tools"]
        ),
        collect_community_operations(
            db,
            main_id,
            since,
            usage["end"],
            usage["userRuns"],
            int(usage["summary"]["totalTokens"] or 0), usage["sessionIds"],
        ),
    )

    return {
        "periodDays": safe_days,
        "summary": usage["summary"],
        "trend": usage["trend"],
        "trendTotals": usage["trendTotals"],
        "timeSeries": usage["timeSeries"],
        "usageBreakdown": usage["usageBreakdown"],
        "modalities": usage.get("modalities", []),
        "mediaUsage": media,
        "models": usage["models"],
        "skills": skills,
        "tools": tools,
        "plugins": plugins,
        "knowledge": knowledge,
        "sandbox": sandbox,
        "adoption": adoption,
        "clients": clients,
    }


async def _supplement_operations(db: Any, main_id: str, safe_days: int) -> dict[str, Any]:
    usage = await query_usage_window(db, main_id, safe_days)
    since = usage["end"] - timedelta(days=safe_days)
    adoption, clients = await collect_community_operations(
        db,
        main_id,
        since,
        usage["end"],
        usage["userRuns"],
        int(usage["summary"]["totalTokens"] or 0), usage["sessionIds"],
    )
    return {"adoption": adoption, "clients": clients, "timeSeries": usage["timeSeries"]}


async def load_capability_analytics(
    db: Any,
    main_id: str,
    days: int,
    *,
    show_cost: bool = True,
) -> dict[str, Any]:
    safe_days = _normalize_days(days)
    reader = get_admin_product_extension().capability_analytics_reader
    payload = None
    if reader is not None:
        payload = await reader(db, main_id, safe_days)
    if payload is None:
        cache_key = f"cap:{main_id}:{safe_days}"
        payload = await cached_compute(
            cache_key,
            CACHE_TTL_SECONDS,
            lambda: _compute_capabilities(db, main_id, safe_days),
        )
    elif db is not None and ("adoption" not in payload or "clients" not in payload or "timeSeries" not in payload):
        extra = await cached_compute(
            f"cap_ops:{main_id}:{safe_days}",
            CACHE_TTL_SECONDS,
            lambda: _supplement_operations(db, main_id, safe_days),
        )
        payload = {**extra, **payload}
    return {
        **payload,
        "permissions": {"cost": show_cost},
        "summary": visible_summary(dict(payload["summary"]), {"cost": show_cost}),
        "mediaUsage": visible_media_usage(payload.get("mediaUsage", []), show_cost),
        "models": _strip_model_costs(list(payload["models"]), show_cost),
    }
