"""Community edition user adoption, department breakdown, and client/OS distribution."""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Any

from app.services.client_metrics import client_metrics
from app.repositories.directory_repository import (
    DEPARTMENT_COLLECTION,
    USER_COLLECTION,
    USER_ORG_REL_COLLECTION,
)

OPS_QUERY_TIMEOUT_MS = 3000
UNASSIGNED_DEPT_ID = "__unassigned__"


async def collect_community_operations(
    db: Any,
    main_id: str,
    since: datetime,
    end: datetime,
    user_runs: dict[str, dict[str, Any]],
    total_window_tokens: int,
    sessions=None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    user_docs, dept_docs, rel_docs, user_tok_rows, bindings, login_sessions, bot_convs = await asyncio.gather(
        db[USER_COLLECTION].find(
            {"main_id": main_id},
            {"name": 1, "login_name": 1, "status": 1, "primary_org_id": 1},
        ).max_time_ms(OPS_QUERY_TIMEOUT_MS).to_list(length=None),
        db[DEPARTMENT_COLLECTION].find(
            {"main_id": main_id},
            {"name": 1},
        ).max_time_ms(OPS_QUERY_TIMEOUT_MS).to_list(length=None),
        db[USER_ORG_REL_COLLECTION].find(
            {"main_id": main_id},
            {"user_id": 1, "org_id": 1, "is_primary": 1},
        ).max_time_ms(OPS_QUERY_TIMEOUT_MS).to_list(length=None),
        db.token_usage_logs.aggregate(
            [
                {"$match": {"main_id": main_id, "created_at": {"$gte": since, "$lt": end}}},
                {
                    "$group": {
                        "_id": "$user_id",
                        "calls": {"$sum": 1},
                        "total_tokens": {"$sum": {"$ifNull": ["$total_tokens", 0]}},
                    }
                },
            ],
            allowDiskUse=False,
            maxTimeMS=OPS_QUERY_TIMEOUT_MS,
        ).to_list(length=None),
        db.agent_kernel_bindings.find(
            {"tenant_id": main_id, "updated_at": {"$gte": since, "$lt": end}},
            {"conversation_id": 1, "user_id": 1, "execution_location": 1, "updated_at": 1},
        ).max_time_ms(OPS_QUERY_TIMEOUT_MS).to_list(length=None),
        db.end_user_sessions.find(
            {
                "main_id": main_id,
                "$or": [
                    {"last_seen_at": {"$gte": since, "$lt": end}},
                    {"created_at": {"$gte": since, "$lt": end}},
                ],
            },
            {"user_id": 1, "client_type": 1, "client_os": 1, "user_agent": 1},
        ).max_time_ms(OPS_QUERY_TIMEOUT_MS).to_list(length=None),
        db.connector_bot_conversations.find(
            {"main_id": main_id, "updated_at": {"$gte": since, "$lt": end}},
            {"conversation_id": 1, "user_id": 1},
        ).max_time_ms(OPS_QUERY_TIMEOUT_MS).to_list(length=None),
    )

    dept_names = {str(d["_id"]): str(d.get("name") or "").strip() for d in dept_docs if d.get("_id")}
    dept_members: dict[str, set[str]] = {did: set() for did in dept_names}
    user_depts: dict[str, list[str]] = {}
    primary_dept: dict[str, str] = {}

    for rel in rel_docs:
        uid = str(rel.get("user_id") or "").strip()
        oid = str(rel.get("org_id") or "").strip()
        if not uid or oid not in dept_names:
            continue
        user_depts.setdefault(uid, []).append(oid)
        if rel.get("is_primary") and uid not in primary_dept:
            primary_dept[uid] = oid

    user_names: dict[str, str] = {}
    enabled_user_ids: set[str] = set()
    for u in user_docs:
        uid = str(u.get("_id") or "").strip()
        if not uid:
            continue
        user_names[uid] = str(u.get("name") or u.get("login_name") or uid).strip()
        is_enabled = str(u.get("status") or "active") == "active"
        if is_enabled:
            enabled_user_ids.add(uid)
        p_oid = str(u.get("primary_org_id") or "").strip()
        if uid not in primary_dept:
            if p_oid in dept_names:
                primary_dept[uid] = p_oid
            elif user_depts.get(uid):
                primary_dept[uid] = user_depts[uid][0]
        if is_enabled:
            assigned = set(user_depts.get(uid) or ())
            if p_oid in dept_names:
                assigned.add(p_oid)
            for did in assigned:
                dept_members[did].add(uid)

    tok_by_user: dict[str, tuple[int, int]] = {}
    bg_calls = bg_tokens = 0
    for row in user_tok_rows:
        raw_uid = str(row.get("_id") or "").strip()
        c = int(row.get("calls") or 0)
        t = int(row.get("total_tokens") or 0)
        if not raw_uid:
            bg_calls += c
            bg_tokens += t
        else:
            prev_c, prev_t = tok_by_user.get(raw_uid, (0, 0))
            tok_by_user[raw_uid] = (prev_c + c, prev_t + t)

    active_user_ids = set(user_runs.keys())
    directory_active = active_user_ids & enabled_user_ids
    enabled_count = len(enabled_user_ids)
    penetration = round((len(directory_active) / enabled_count) * 100.0, 1) if enabled_count > 0 else None

    # Primary-department additive buckets ensure token/task sums never double-count multi-dept users.
    dept_vol: dict[str, dict[str, int]] = {
        did: {"sessions": 0, "tasks": 0, "calls": 0, "totalTokens": 0}
        for did in dept_names
    }
    unassigned_enabled = {uid for uid in enabled_user_ids if uid not in primary_dept}
    unassigned_active: set[str] = set()
    unassigned_vol = {"sessions": 0, "tasks": 0, "calls": 0, "totalTokens": 0}

    department_sessions: dict[str, set[str]] = {}
    all_observed_users = set(user_runs.keys()) | set(tok_by_user.keys())
    top_users_raw: list[dict[str, Any]] = []
    for uid in all_observed_users:
        r_info = user_runs.get(uid)
        u_sess = len(r_info["sessions"]) if r_info else 0
        u_tasks = int(r_info["tasks"]) if r_info else 0
        u_calls, u_tokens = tok_by_user.get(uid, (0, 0))
        p_did = primary_dept.get(uid, "")
        if p_did in dept_vol:
            target = dept_vol[p_did]
        else:
            target = unassigned_vol
            if uid in active_user_ids:
                unassigned_active.add(uid)
        if r_info:
            bucket = p_did if p_did in dept_vol else UNASSIGNED_DEPT_ID
            shared = department_sessions.setdefault(bucket, set())
            shared.update(r_info["sessions"])
            target["sessions"] = len(shared)
        target["tasks"] += u_tasks
        target["calls"] += u_calls
        target["totalTokens"] += u_tokens

        if uid in active_user_ids or u_calls > 0:
            top_users_raw.append(
                {
                    "userId": uid,
                    "name": user_names.get(uid) or uid[-8:],
                    "departmentName": dept_names.get(p_did, ""),
                    "isUnassigned": not bool(p_did),
                    "sessions": u_sess,
                    "tasks": u_tasks,
                    "calls": u_calls,
                    "totalTokens": u_tokens,
                    "tokenShare": round((u_tokens / total_window_tokens) * 100.0, 1) if total_window_tokens > 0 else 0.0,
                }
            )

    top_users_raw.sort(key=lambda x: (x["tasks"], x["totalTokens"], x["calls"]), reverse=True)

    dept_rows: list[dict[str, Any]] = []
    active_dept_count = 0
    for did, dname in dept_names.items():
        members = dept_members[did]
        act_in_dept = len(members & active_user_ids)
        if act_in_dept > 0:
            active_dept_count += 1
        vol = dept_vol[did]
        m_cnt = len(members)
        dept_rows.append(
            {
                "departmentId": did,
                "departmentName": dname,
                "isUnassigned": False,
                "memberCount": m_cnt,
                "activeUsers": act_in_dept,
                "penetrationRate": round((act_in_dept / m_cnt) * 100.0, 1) if m_cnt > 0 else None,
                "sessions": vol["sessions"],
                "tasks": vol["tasks"],
                "calls": vol["calls"],
                "totalTokens": vol["totalTokens"],
                "tokenShare": round((vol["totalTokens"] / total_window_tokens) * 100.0, 1) if total_window_tokens > 0 else 0.0,
            }
        )

    if unassigned_enabled or unassigned_active or unassigned_vol["calls"] > 0:
        u_m_cnt = len(unassigned_enabled)
        u_act_cnt = len(unassigned_active)
        dept_rows.append(
            {
                "departmentId": UNASSIGNED_DEPT_ID,
                "departmentName": "",
                "isUnassigned": True,
                "memberCount": u_m_cnt,
                "activeUsers": u_act_cnt,
                "penetrationRate": round((u_act_cnt / u_m_cnt) * 100.0, 1) if u_m_cnt > 0 else None,
                "sessions": unassigned_vol["sessions"],
                "tasks": unassigned_vol["tasks"],
                "calls": unassigned_vol["calls"],
                "totalTokens": unassigned_vol["totalTokens"],
                "tokenShare": round((unassigned_vol["totalTokens"] / total_window_tokens) * 100.0, 1)
                if total_window_tokens > 0
                else 0.0,
            }
        )

    dept_rows.sort(
        key=lambda x: (0 if x["isUnassigned"] else 1, x["activeUsers"], x["totalTokens"], x["memberCount"]),
        reverse=True,
    )

    adoption = {
        "totalUsers": len(user_docs),
        "enabledUsers": enabled_count,
        "activeUsers": len(active_user_ids),
        "directoryActiveUsers": len(directory_active),
        "inactiveUsers": max(0, enabled_count - len(directory_active)),
        "penetrationRate": penetration,
        "totalDepartments": len(dept_names),
        "activeDepartments": active_dept_count,
        "departments": dept_rows[:30],
        "topUsers": top_users_raw[:10],
        "backgroundUsage": {
            "calls": bg_calls,
            "totalTokens": bg_tokens,
            "tokenShare": round((bg_tokens / total_window_tokens) * 100.0, 1) if total_window_tokens > 0 else 0.0,
        },
    }
    return adoption, client_metrics(user_runs, bindings, login_sessions, bot_convs, sessions)
