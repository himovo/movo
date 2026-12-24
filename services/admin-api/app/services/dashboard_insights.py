"""Dashboard workbench insights: multi-metric trend, graded alerts, resource growth, and audit feed."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from typing import Any

from app.api.audit_messages import localize_audit_page
from app.repositories.directory_repository import USER_COLLECTION
from app.repositories.model_repository import INSTANCE_COLLECTION
from app.services.analytics_cache import cached_compute
from app.services.capability_analytics import load_capability_analytics
from app.system_audit.query import SystemAuditQuery


async def _collect_resource_growth(db: Any, main_id: str) -> dict[str, int]:
    since_7d = datetime.utcnow() - timedelta(days=7)
    users_new, docs_new, wiki_new, skills_new, plugins_new, tools_new, models_new = await asyncio.gather(
        db[USER_COLLECTION].count_documents({"main_id": main_id, "created_at": {"$gte": since_7d}}),
        db.knowledge_documents.count_documents({"main_id": main_id, "deleted_at": None, "created_at": {"$gte": since_7d}}),
        db.knowledge_wiki_pages.count_documents({"main_id": main_id, "status": "active", "created_at": {"$gte": since_7d}}),
        db.skills.count_documents({"main_id": main_id, "created_at": {"$gte": since_7d}}),
        db.dsh_plugin_installations.count_documents({"main_id": main_id, "engine": "dsh", "owner_user_id": "", "created_at": {"$gte": since_7d}}),
        db.external_tools.count_documents({"main_id": main_id, "created_at": {"$gte": since_7d}}),
        db[INSTANCE_COLLECTION].count_documents({"main_id": main_id, "created_at": {"$gte": since_7d}}),
    )
    return {
        "users": int(users_new),
        "docs": int(docs_new),
        "wiki": int(wiki_new),
        "skills": int(skills_new),
        "plugins": int(plugins_new),
        "tools": int(tools_new),
        "models": int(models_new),
    }


def _build_graded_alerts(
    assets: dict[str, Any],
    cap: dict[str, Any],
) -> list[dict[str, Any]]:
    alerts: list[dict[str, Any]] = []
    models = assets.get("models") or {}
    tools = assets.get("tools") or {}
    skills = assets.get("skills") or {}
    knowledge = cap.get("knowledge") or {}
    docs = knowledge.get("documents") or {}
    wiki = knowledge.get("wiki") or {}
    graph = knowledge.get("graph") or {}
    sandbox = cap.get("sandbox") or {}
    summary = cap.get("summary") or {}

    if int(models.get("failedHealth") or 0) > 0:
        alerts.append({"id": "model_failed", "severity": "critical", "code": "modelFailed", "count": int(models["failedHealth"]), "route": "/models"})
    if int(tools.get("failed") or 0) > 0:
        alerts.append({"id": "tool_failed", "severity": "critical", "code": "toolFailed", "count": int(tools["failed"]), "route": "/tools"})
    if bool(sandbox.get("enabled")) and not bool(sandbox.get("healthy")):
        alerts.append({"id": "sandbox_offline", "severity": "critical", "code": "sandboxOffline", "count": 1, "route": "/settings/sandbox"})

    if int(models.get("activeChat", models.get("total")) or 0) == 0:
        alerts.append({"id": "no_models", "severity": "warning", "code": "noModels", "count": 0, "route": "/models"})
    if int(docs.get("failed") or 0) > 0:
        alerts.append({"id": "doc_failed", "severity": "warning", "code": "docFailed", "count": int(docs["failed"]), "route": "/knowledge/documents"})
    wiki_graph_failed = int(wiki.get("failedJobs") or 0) + int(graph.get("failedJobs") or 0)
    if wiki_graph_failed > 0:
        alerts.append({"id": "kg_failed", "severity": "warning", "code": "wikiGraphFailed", "count": wiki_graph_failed, "route": "/knowledge/wiki"})
    if int(summary.get("failedCalls") or 0) > 0:
        alerts.append({"id": "calls_failed", "severity": "warning", "code": "failedCalls", "count": int(summary["failedCalls"]), "route": "/token-stats"})
    if int(sandbox.get("skillFailed") or 0) > 0:
        alerts.append({"id": "skill_build_failed", "severity": "warning", "code": "skillBuildFailed", "count": int(sandbox["skillFailed"]), "route": "/skills"})

    if int(tools.get("untested") or 0) > 0:
        alerts.append({"id": "tool_untested", "severity": "notice", "code": "toolUntested", "count": int(tools["untested"]), "route": "/tools"})
    if int(skills.get("total") or 0) > 0 and int(skills.get("enabled") or 0) == 0:
        alerts.append({"id": "skills_disabled", "severity": "notice", "code": "noSkillsEnabled", "count": int(skills["total"]), "route": "/skills"})
    if int(summary.get("unpricedCalls") or 0) > 0:
        alerts.append({"id": "unpriced_calls", "severity": "notice", "code": "unpricedCalls", "count": int(summary["unpricedCalls"]), "route": "/models"})

    return alerts


async def build_dashboard_insights(
    db: Any,
    main_id: str,
    days: int,
    assets: dict[str, Any],
    accept_language: str | None = None,
    show_cost: bool = True,
) -> dict[str, Any]:
    safe_days = 1 if days <= 1 else (7 if days <= 7 else (30 if days <= 30 else 365))
    cap, growth = await asyncio.gather(
        load_capability_analytics(db, main_id, safe_days, show_cost=show_cost),
        cached_compute(f"dash_growth:{main_id}", 60.0, lambda: _collect_resource_growth(db, main_id)),
    )

    async def _load_recent_ops() -> dict[str, Any]:
        query = SystemAuditQuery(db)
        page = await query.list_logs(main_id=main_id, category="management", page=1, page_size=6)
        if page.get("items"):
            return page
        return await query.list_logs(main_id=main_id, category="legacy", page=1, page_size=6)

    audit_raw = await cached_compute(f"dash_ops:{main_id}", 20.0, _load_recent_ops)
    audit_page = localize_audit_page(audit_raw, accept_language)

    knowledge = cap["knowledge"]
    docs = knowledge["documents"]
    wiki = knowledge["wiki"]
    graph = knowledge["graph"]
    sandbox = cap["sandbox"]
    alerts = _build_graded_alerts(assets, cap)

    high_failure = [
        {
            "name": item["name"],
            "kind": item["kind"],
            "calls": item["calls"],
            "failedCalls": item["failedCalls"],
            "successRate": item["successRate"],
        }
        for item in cap["tools"]["items"]
        if int(item.get("failedCalls") or 0) > 0
    ]
    high_failure.sort(key=lambda x: (x["failedCalls"], -x["successRate"] if x["successRate"] is not None else -100), reverse=True)

    active_bg_jobs = int(docs.get("processing") or 0) + int(wiki.get("runningJobs") or 0) + int(graph.get("runningJobs") or 0)

    return {
        "periodDays": safe_days,
        "windowSummary": cap["summary"],
        "trend": cap["trend"],
        "trendTotals": cap.get("trendTotals"),
        "timeSeries": cap.get("timeSeries"),
        "alerts": alerts,
        "alertCounts": {
            "total": len(alerts),
            "critical": sum(1 for a in alerts if a["severity"] == "critical"),
            "warning": sum(1 for a in alerts if a["severity"] == "warning"),
            "notice": sum(1 for a in alerts if a["severity"] == "notice"),
        },
        "resources": [
            {"key": "users", "total": assets["users"]["total"], "sub": assets["users"]["departments"], "recent7d": growth["users"], "route": "/organizations/users"},
            {"key": "knowledgeDocs", "total": docs["indexed"], "sub": docs["total"], "recent7d": growth["docs"], "route": "/knowledge/documents"},
            {"key": "wikiGraph", "total": wiki["activePages"], "sub": graph["nodes"], "recent7d": growth["wiki"], "route": "/knowledge/wiki"},
            {"key": "skills", "total": assets["skills"]["total"], "sub": assets["skills"]["enabled"], "recent7d": growth["skills"], "route": "/skills"},
            {"key": "plugins", "total": cap["plugins"]["installedTotal"], "sub": cap["plugins"]["enabled"], "recent7d": growth["plugins"], "route": "/dsh-plugins"},
            {"key": "tools", "total": assets["tools"]["total"], "sub": assets["tools"]["mcp"], "recent7d": growth["tools"], "route": "/tools"},
            {"key": "models", "total": assets["models"]["total"], "sub": assets["models"]["active"], "recent7d": growth["models"], "route": "/models"},
        ],
        "recentOperations": audit_page.get("items") or [],
        "rankings": {
            "skills": [s for s in cap["skills"]["items"] if s["calls"] > 0][:5],
            "tools": [t for t in cap["tools"]["items"] if t["calls"] > 0][:5],
            "models": [m for m in cap["models"] if m["calls"] > 0][:5],
            "failures": high_failure[:5],
        },
        "runtimeSlot": {
            "sandboxEnabled": sandbox["enabled"],
            "sandboxHealthy": sandbox["healthy"],
            "sandboxRunning": sandbox["running"],
            "sandboxCapacity": sandbox["capacity"],
            "activeBackgroundJobs": active_bg_jobs,
        },
    }
