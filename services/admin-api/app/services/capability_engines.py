"""Bounded collectors for Skills, MCP/Tools, Plugins, Knowledge/Wiki/Graph, and Sandbox."""

from __future__ import annotations

import asyncio
from app.services.report_tool_names import register_tool, tool_kind
from datetime import datetime
from typing import Any


from app.api.routes.sandbox_settings import _status as read_sandbox_status

SKILL_COLLECTION = "skills"
TOOL_COLLECTION = "external_tools"
PLUGIN_INSTALL_COLLECTION = "dsh_plugin_installations"
KNOWLEDGE_DOCS_COLLECTION = "knowledge_documents"
WIKI_PAGES_COLLECTION = "knowledge_wiki_pages"
KNOWLEDGE_USAGE_COLLECTION = "knowledge_usage_events"

SANDBOX_TOOLS = frozenset({"run_code", "run_script", "bash", "pwsh", "apply_patch"})
KNOWLEDGE_TOOLS = frozenset({"knowledge_search", "knowledge_browse", "knowledge_read_document"})
ENGINE_QUERY_TIMEOUT_MS = 3000


async def collect_skills_metrics(db: Any, main_id: str, activity: dict) -> dict[str, Any]:
    skill_docs = await db[SKILL_COLLECTION].find(
        {"main_id": main_id}, {"name": 1, "type": 1, "enabled": 1}
    ).max_time_ms(3000).to_list(length=None)
    catalog_by_id: dict[str, dict[str, Any]] = {}
    enabled_count = workflow_count = writing_count = 0
    for doc in skill_docs:
        name = str(doc.get("name") or "").strip()
        kind = str(doc.get("type") or "standard")
        enabled = bool(doc.get("enabled", True))
        if enabled:
            enabled_count += 1
        if kind == "workflow":
            workflow_count += 1
        elif kind == "writing_style":
            writing_count += 1
        if name:
            catalog_by_id[str(doc["_id"])] = {"id": str(doc.get("_id") or ""), "name": name, "kind": kind, "enabled": enabled}

    items = []
    seen = set()
    total_calls = 0
    for (scope, source), row in activity.items():
        raw_id = source.removeprefix("org_skill:")
        meta = catalog_by_id.get(raw_id, {}) if scope == "organization" else {}
        if meta:
            seen.add(raw_id)
        total_calls += row["calls"]
        items.append({
            "id": f"{scope}:{source}", "name": row["name"], "kind": meta.get("kind", "standard"),
            "enabled": meta.get("enabled", False), "calls": row["calls"], "failedCalls": row["failed"],
            "successRate": round(100 * (1 - row["failed"] / row["resolved"]), 1) if row["resolved"] else None,
            "uniqueUsers": len(row["users"]),
        })

    for name, meta in catalog_by_id.items():
        if name not in seen and len(items) < 50:
            items.append({
                "id": meta["id"],
                "name": meta["name"],
                "kind": meta["kind"],
                "enabled": meta["enabled"],
                "calls": 0,
                "failedCalls": 0,
                "successRate": None,
                "uniqueUsers": 0,
            })

    items.sort(key=lambda x: (x["calls"], 1 if x["enabled"] else 0), reverse=True)
    return {
        "total": len(skill_docs),
        "enabled": enabled_count,
        "workflow": workflow_count,
        "writingStyle": writing_count,
        "invocations": total_calls,
        "activeCount": sum(1 for item in items if item["calls"] > 0),
        "items": items[:30],
    }


async def collect_tools_and_mcp_metrics(
    db: Any, main_id: str, tool_rollup: dict[str, dict[str, int]]
) -> dict[str, Any]:
    tool_docs = await db[TOOL_COLLECTION].find(
        {"main_id": main_id},
        {"name": 1, "type": 1, "status": 1, "last_test_status": 1, "discovered_tools": 1},
    ).max_time_ms(3000).to_list(length=None)

    active_total = mcp_total = failed_test = untested = 0
    fn_catalog: dict[str, dict[str, str]] = {}
    for doc in tool_docs:
        t_name = str(doc.get("name") or "").strip()
        t_type = str(doc.get("type") or "http").lower()
        t_status = str(doc.get("status") or "active")
        test_status = str(doc.get("last_test_status") or "untested")
        if t_status == "active":
            active_total += 1
        if t_type == "mcp":
            mcp_total += 1
        if test_status == "failed":
            failed_test += 1
        elif test_status in ("", "None", "untested"):
            untested += 1
        meta = {"displayName": t_name, "kind": "mcp" if t_type == "mcp" else "external", "health": test_status}
        register_tool(fn_catalog, doc, meta)

    items = []
    total_calls = 0
    for name, item in tool_rollup.items():
        meta = fn_catalog.get(name, {})
        c = item["calls"]
        f = min(c, item["failedCalls"])
        total_calls += c
        timed = item["timedCalls"]
        items.append({
            "name": name,
            "serverName": meta.get("displayName", ""),
            "kind": meta.get("kind") or tool_kind(name),
            "healthStatus": meta.get("health", "unknown"),
            "calls": c,
            "failedCalls": f,
            "successRate": round(((c - f) / c) * 100, 1) if c > 0 else None,
            "avgDurationMs": int(item["durationSum"] / timed) if timed > 0 else 0,
        })
    items.sort(key=lambda x: x["calls"], reverse=True)

    return {
        "configuredTotal": len(tool_docs),
        "active": active_total,
        "mcpServers": mcp_total,
        "failedHealth": failed_test,
        "untested": untested,
        "invocations": total_calls,
        "items": items,
    }


async def collect_plugins_metrics(db: Any, main_id: str, activity: dict) -> dict[str, Any]:
    installs = await db[PLUGIN_INSTALL_COLLECTION].find(
        {"main_id": main_id, "engine": "dsh", "owner_user_id": ""}, {"name": 1, "version": 1, "enabled": 1, "tool_names": 1}
    ).max_time_ms(3000).to_list(length=None)
    catalog: dict[str, dict[str, Any]] = {}
    enabled_total = 0
    for doc in installs:
        name = str(doc.get("name") or "").strip()
        en = bool(doc.get("enabled", True))
        if en:
            enabled_total += 1
        if name:
            catalog[name] = {
                "name": name,
                "version": str(doc.get("version") or ""),
                "enabled": en,
                "toolCount": len(doc.get("tool_names") or []),
            }

    items = []
    seen = set()
    total_calls = 0
    for name, row in activity.items():
        seen.add(name)
        calls = row["calls"]
        fail = row["failedCalls"]
        succ = calls - fail
        total_calls += calls
        meta = catalog.get(name, {"name": name, "version": "", "enabled": True, "toolCount": 0})
        items.append({
            "name": name,
            "version": meta["version"],
            "enabled": meta["enabled"],
            "toolCount": meta["toolCount"],
            "calls": calls,
            "failedCalls": fail,
            "successRate": round((succ / calls) * 100, 1) if calls > 0 else 100.0,
            "uniqueUsers": len([u for u in (row.get("users") or []) if u]),
        })

    for name, meta in catalog.items():
        if name not in seen:
            items.append({
                "name": name,
                "version": meta["version"],
                "enabled": meta["enabled"],
                "toolCount": meta["toolCount"],
                "calls": 0,
                "failedCalls": 0,
                "successRate": None,
                "uniqueUsers": 0,
            })
    items.sort(key=lambda x: (x["calls"], 1 if x["enabled"] else 0), reverse=True)
    return {
        "installedTotal": len(installs),
        "enabled": enabled_total,
        "invocations": total_calls,
        "items": items[:30],
    }


async def collect_knowledge_and_sandbox_metrics(
    db: Any,
    main_id: str,
    since: datetime,
    end: datetime,
    stages_map: dict[str, dict[str, int]],
    tool_rollup: dict[str, dict[str, int]],
) -> tuple[dict[str, Any], dict[str, Any]]:
    doc_stats = await db[KNOWLEDGE_DOCS_COLLECTION].aggregate(
        [
            {"$match": {"main_id": main_id, "deleted_at": None}},
            {
                "$group": {
                    "_id": None,
                    "total": {"$sum": 1},
                    "personal": {"$sum": {"$cond": [{"$eq": ["$scope", "personal"]}, 1, 0]}},
                    "indexed": {"$sum": {"$cond": [{"$eq": ["$status", "indexed"]}, 1, 0]}},
                    "failed": {"$sum": {"$cond": [{"$eq": ["$status", "failed"]}, 1, 0]}},
                    "processing": {"$sum": {"$cond": [{"$in": ["$status", ["processing", "queued", "parsing", "chunking", "indexing"]]}, 1, 0]}},
                    "wikiReady": {"$sum": {"$cond": [{"$eq": ["$wiki_status", "ready"]}, 1, 0]}},
                    "wikiRunning": {"$sum": {"$cond": [{"$in": ["$wiki_status", ["running", "queued"]]}, 1, 0]}},
                    "wikiFailed": {"$sum": {"$cond": [{"$eq": ["$wiki_status", "failed"]}, 1, 0]}},
                    "graphReady": {"$sum": {"$cond": [{"$eq": ["$graph_status", "ready"]}, 1, 0]}},
                    "graphRunning": {"$sum": {"$cond": [{"$in": ["$graph_status", ["running", "queued"]]}, 1, 0]}},
                    "graphFailed": {"$sum": {"$cond": [{"$eq": ["$graph_status", "failed"]}, 1, 0]}},
                    "graphNodes": {"$sum": {"$ifNull": ["$graph_node_count", 0]}},
                    "graphFacts": {"$sum": {"$ifNull": ["$graph_fact_count", 0]}},
                }
            },
        ],
        maxTimeMS=ENGINE_QUERY_TIMEOUT_MS,
    ).to_list(length=1)
    ds = doc_stats[0] if doc_stats else {}

    wiki_pages = await db[WIKI_PAGES_COLLECTION].count_documents({"main_id": main_id, "status": "active"})
    usage_rows = await db[KNOWLEDGE_USAGE_COLLECTION].aggregate(
        [
            {"$match": {"main_id": main_id, "created_at": {"$gte": since, "$lt": end}}},
            {"$group": {"_id": {"kind": "$kind", "channel": "$channel"}, "count": {"$sum": 1}}},
        ],
        maxTimeMS=ENGINE_QUERY_TIMEOUT_MS,
    ).to_list(length=10)
    ku: dict[tuple[str, str], int] = {
        (str((r.get("_id") or {}).get("kind")), str((r.get("_id") or {}).get("channel"))): int(r.get("count") or 0)
        for r in usage_rows
    }

    retrieval_calls = sum(int((tool_rollup.get(k) or {}).get("calls") or 0) for k in KNOWLEDGE_TOOLS)
    wiki_stage = stages_map.get("knowledge_wiki") or {}
    graph_stage = stages_map.get("knowledge_graph") or {}
    index_stage = stages_map.get("knowledge_index") or {}

    knowledge = {
        "documents": {
            "total": int(ds.get("total") or 0),
            "organization": max(0, int(ds.get("total") or 0) - int(ds.get("personal") or 0)),
            "personal": int(ds.get("personal") or 0),
            "indexed": int(ds.get("indexed") or 0),
            "processing": int(ds.get("processing") or 0),
            "failed": int(ds.get("failed") or 0),
        },
        "retrievalCalls": retrieval_calls,
        "indexTokens": int(index_stage.get("totalTokens") or 0),
        "wiki": {
            "activePages": wiki_pages,
            "readyDocs": int(ds.get("wikiReady") or 0),
            "runningJobs": int(ds.get("wikiRunning") or 0),
            "failedJobs": int(ds.get("wikiFailed") or 0),
            "questionHits": ku.get(("wiki", "question"), 0),
            "views": ku.get(("wiki", "view"), 0),
            "generationCalls": int(wiki_stage.get("calls") or 0),
            "generationTokens": int(wiki_stage.get("totalTokens") or 0),
        },
        "graph": {
            "readyDocs": int(ds.get("graphReady") or 0),
            "runningJobs": int(ds.get("graphRunning") or 0),
            "failedJobs": int(ds.get("graphFailed") or 0),
            "nodes": int(ds.get("graphNodes") or 0),
            "facts": int(ds.get("graphFacts") or 0),
            "questionHits": ku.get(("graph", "question"), 0),
            "views": ku.get(("graph", "view"), 0),
            "generationCalls": int(graph_stage.get("calls") or 0),
            "generationTokens": int(graph_stage.get("totalTokens") or 0),
        },
    }

    live_sb = await asyncio.to_thread(read_sandbox_status)
    sb_calls = sum(int((tool_rollup.get(k) or {}).get("calls") or 0) for k in SANDBOX_TOOLS)
    sb_failed = sum(int((tool_rollup.get(k) or {}).get("failedCalls") or 0) for k in SANDBOX_TOOLS)
    sandbox = {
        "enabled": bool(live_sb.get("enabled")),
        "healthy": bool(live_sb.get("healthy")),
        "running": int(live_sb.get("running") or 0),
        "pending": int(live_sb.get("pending") or 0),
        "capacity": int(live_sb.get("capacity") or 0),
        "taskCapacity": int(live_sb.get("task_capacity") or 0),
        "residentContainers": int(live_sb.get("resident_containers") or 0),
        "pluginRuntimes": int(live_sb.get("plugin_runtimes") or 0),
        "cleanReady": int(live_sb.get("clean_ready") or 0),
        "cleanHits": int(live_sb.get("clean_hits") or 0),
        "cleanMisses": int(live_sb.get("clean_misses") or 0),
        "skillBuilds": int(live_sb.get("skill_builds") or 0),
        "skillFailed": int(live_sb.get("skill_failed") or 0),
        "executionCalls": sb_calls,
        "failedCalls": min(sb_calls, sb_failed),
        "successRate": round(((sb_calls - min(sb_calls, sb_failed)) / sb_calls) * 100, 1) if sb_calls > 0 else None,
    }
    return knowledge, sandbox
