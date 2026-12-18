from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from typing import Any

from app.core.db import get_db
from app.repositories.directory_repository import (
    DEPARTMENT_COLLECTION,
    USER_IDENTITY_COLLECTION,
    ensure_root_department,
)
from .contracts import ExternalDepartmentRecord
from .identity_merger import (
    deactivate_user_binding,
    resolve_assignable_roles,
    upsert_external_user,
)
from .registry import connector_registry
from .repository import (
    CONNECTOR_COLLECTION,
    SYNC_RUN_COLLECTION,
    decrypt_connector_secrets,
    get_connector,
    get_identity_policy,
)

_SYNC_LOCKS: dict[str, asyncio.Lock] = {}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _lock_for(connector_id: str) -> asyncio.Lock:
    lock = _SYNC_LOCKS.get(connector_id)
    if lock is None:
        lock = asyncio.Lock()
        _SYNC_LOCKS[connector_id] = lock
    return lock


def _topological_departments(items: list[ExternalDepartmentRecord]) -> list[ExternalDepartmentRecord]:
    by_id = {item.external_id: item for item in items if item.external_id and item.external_id != "0"}
    ordered: list[ExternalDepartmentRecord] = []
    visited: set[str] = set()
    visiting: set[str] = set()

    def visit(ext_id: str) -> None:
        if ext_id in visited or ext_id in visiting:
            return
        node = by_id.get(ext_id)
        if node is None:
            return
        visiting.add(ext_id)
        if node.parent_external_id and node.parent_external_id in by_id:
            visit(node.parent_external_id)
        visiting.discard(ext_id)
        visited.add(ext_id)
        ordered.append(node)

    for ext_id in sorted(by_id, key=lambda key: (by_id[key].order, key)):
        visit(ext_id)
    return ordered


async def _load_org_name(main_id: str) -> str:
    org = await get_db()["organizations"].find_one({"main_id": main_id}, {"org_name": 1})
    return str((org or {}).get("org_name") or main_id)


async def run_directory_sync(
    main_id: str,
    connector_id: str,
    *,
    trigger: str = "manual",
    operator: str = "system",
) -> dict[str, Any]:
    lock = _lock_for(connector_id)
    if lock.locked():
        raise RuntimeError("Directory sync is already running for this connector")

    async with lock:
        db = get_db()
        connector = await get_connector(main_id, connector_id)
        if connector is None:
            raise LookupError("Connector not found")

        provider = str(connector.get("provider") or "")
        adapter = connector_registry.require(provider)
        secrets = decrypt_connector_secrets(connector)
        config = dict(connector.get("config") or {})
        dir_cfg = dict(connector.get("directory") or {})
        policy = await get_identity_policy(main_id)
        org_name = await _load_org_name(main_id)

        run_id = f"sync_{uuid.uuid4().hex[:16]}"
        started_at = utcnow()
        stats: dict[str, Any] = {
            "departmentsCreated": 0,
            "departmentsUpdated": 0,
            "usersCreated": 0,
            "usersUpdated": 0,
            "usersLinked": 0,
            "usersDeactivated": 0,
            "sessionsRevoked": 0,
            "warnings": [],
            "errors": [],
        }
        await db[CONNECTOR_COLLECTION].update_one(
            {"_id": connector_id, "main_id": main_id},
            {"$set": {"directory.last_sync_status": "running", "directory.last_sync_error": ""}},
        )

        try:
            snapshot = await adapter.fetch_directory(config, secrets, dir_cfg)
            stats["warnings"] = list(snapshot.warnings[:20])

            await ensure_root_department(main_id)
            root_doc = await db[DEPARTMENT_COLLECTION].find_one({"main_id": main_id, "code": "root"})
            if not root_doc:
                raise RuntimeError("Root department initialization failed")
            root_id = str(root_doc["_id"])
            root_name = str(root_doc.get("name") or "")

            ext_to_dept: dict[str, dict[str, Any]] = {
                "0": {"id": root_id, "name": root_name, "path_ids": [], "path_names": []}
            }
            root_ext = str(dir_cfg.get("root_external_dept_id") or "0").strip() or "0"
            ext_to_dept[root_ext] = ext_to_dept["0"]

            for dept in _topological_departments(snapshot.departments):
                parent_info = ext_to_dept.get(dept.parent_external_id) or ext_to_dept["0"]
                parent_id = parent_info["id"]
                path_ids = [*parent_info["path_ids"], parent_id]
                path_names = [*parent_info["path_names"], parent_info["name"]]
                now = utcnow()
                existing_dept = await db[DEPARTMENT_COLLECTION].find_one(
                    {"main_id": main_id, "connector_id": connector_id, "source_dept_id": dept.external_id}
                )
                status_val = "active" if dept.active else "disabled"
                if existing_dept is None:
                    code_suffix = connector_id[-6:] if len(connector_id) >= 6 else connector_id
                    code = f"{provider}_{code_suffix}_{dept.external_id}"[:64]
                    doc = {
                        "main_id": main_id,
                        "name": dept.name.strip() or dept.external_id,
                        "code": code,
                        "parent_id": parent_id,
                        "path_ids": path_ids,
                        "path_names": path_names,
                        "status": status_val,
                        "source": provider,
                        "connector_id": connector_id,
                        "source_dept_id": dept.external_id,
                        "leader_user_ids": [],
                        "created_at": now,
                        "updated_at": now,
                    }
                    ins = await db[DEPARTMENT_COLLECTION].insert_one(doc)
                    dept_id = str(ins.inserted_id)
                    stats["departmentsCreated"] += 1
                else:
                    dept_id = str(existing_dept["_id"])
                    await db[DEPARTMENT_COLLECTION].update_one(
                        {"_id": existing_dept["_id"]},
                        {
                            "$set": {
                                "name": dept.name.strip() or existing_dept.get("name", ""),
                                "parent_id": parent_id,
                                "path_ids": path_ids,
                                "path_names": path_names,
                                "status": status_val,
                                "source": provider,
                                "updated_at": now,
                            }
                        },
                    )
                    stats["departmentsUpdated"] += 1
                ext_to_dept[dept.external_id] = {
                    "id": dept_id,
                    "name": dept.name.strip() or dept.external_id,
                    "path_ids": path_ids,
                    "path_names": path_names,
                }

            role_ids, primary_role_id = await resolve_assignable_roles(
                main_id,
                list(dir_cfg.get("default_role_ids") or []),
                str(dir_cfg.get("primary_role_id") or ""),
            )
            merge_order = list(policy.get("mergeMatchOrder") or ["employee_no", "mobile", "email"])
            auto_link = bool(policy.get("autoLinkOnMatch", True))

            ext_user_to_movo: dict[str, str] = {}
            dept_leaders: dict[str, list[str]] = {}
            active_seen_provider_ids: set[str] = set()

            for record in snapshot.users:
                mapped_depts = [
                    ext_to_dept[ext_d]["id"]
                    for ext_d in record.department_external_ids
                    if ext_d in ext_to_dept
                ]
                if not mapped_depts:
                    mapped_depts = [root_id]
                primary_ext = record.primary_department_external_id
                primary_dept = ext_to_dept[primary_ext]["id"] if primary_ext in ext_to_dept else mapped_depts[0]
                try:
                    movo_uid, outcome = await upsert_external_user(
                        main_id=main_id,
                        org_name=org_name,
                        connector_id=connector_id,
                        connector_name=str(connector.get("name") or provider),
                        provider=provider,
                        record=record,
                        department_ids=mapped_depts,
                        primary_department_id=primary_dept,
                        role_ids=role_ids,
                        primary_role_id=primary_role_id,
                        merge_order=merge_order,
                        auto_link_on_match=auto_link,
                    )
                except Exception as exc:
                    stats["errors"].append(f"{record.name or record.provider_user_id}: {exc}")
                    continue

                if record.active and movo_uid:
                    active_seen_provider_ids.add(record.provider_user_id)
                    for ext_key in (record.provider_user_id, record.open_id, record.external_user_id):
                        if ext_key:
                            ext_user_to_movo[ext_key] = movo_uid
                    for led_ext_dept in record.leader_of_department_external_ids:
                        dept_leaders.setdefault(led_ext_dept, []).append(movo_uid)

                if outcome == "created":
                    stats["usersCreated"] += 1
                elif outcome == "linked":
                    stats["usersLinked"] += 1
                elif outcome == "updated":
                    stats["usersUpdated"] += 1
                elif outcome == "deactivated":
                    stats["usersDeactivated"] += 1

            if bool(dir_cfg.get("sync_department_leaders", True)):
                for dept in snapshot.departments:
                    leaders = list(dept_leaders.get(dept.external_id, []))
                    for ext_leader in dept.leader_external_user_ids:
                        mapped_uid = ext_user_to_movo.get(ext_leader)
                        if mapped_uid:
                            leaders.append(mapped_uid)
                    unique_leaders = list(dict.fromkeys(leaders))
                    mapped_dept = ext_to_dept.get(dept.external_id)
                    if mapped_dept and mapped_dept["id"] != root_id:
                        await db[DEPARTMENT_COLLECTION].update_one(
                            {"main_id": main_id, "connector_id": connector_id, "source_dept_id": dept.external_id},
                            {"$set": {"leader_user_ids": unique_leaders, "updated_at": utcnow()}},
                        )

            if bool(dir_cfg.get("deactivate_missing_users", True)) and snapshot.full_scope:
                bound_rows = await db[USER_IDENTITY_COLLECTION].find(
                    {"main_id": main_id, "connector_id": connector_id, "bind_status": "bound"}
                ).to_list(length=20000)
                for row in bound_rows:
                    p_uid = str(row.get("provider_user_id") or "")
                    u_id = str(row.get("user_id") or "")
                    if p_uid and p_uid not in active_seen_provider_ids:
                        revoked = await deactivate_user_binding(main_id, connector_id, provider, u_id, p_uid)
                        stats["usersDeactivated"] += 1
                        stats["sessionsRevoked"] += revoked

            finished_at = utcnow()
            status_label = "completed_with_errors" if stats["errors"] else "succeeded"
            await db[CONNECTOR_COLLECTION].update_one(
                {"_id": connector_id, "main_id": main_id},
                {
                    "$set": {
                        "directory.last_sync_at": finished_at,
                        "directory.last_sync_status": status_label,
                        "directory.last_sync_summary": {k: v for k, v in stats.items() if not isinstance(v, list)}
                        | {"errorCount": len(stats["errors"]), "warningCount": len(stats["warnings"])},
                        "directory.last_sync_error": "; ".join(stats["errors"][:3]),
                    }
                },
            )
            run_doc = {
                "_id": run_id,
                "main_id": main_id,
                "connector_id": connector_id,
                "provider": provider,
                "trigger": trigger,
                "operator": operator,
                "status": status_label,
                "stats": stats,
                "started_at": started_at,
                "finished_at": finished_at,
            }
            await db[SYNC_RUN_COLLECTION].insert_one(run_doc)
            return run_doc
        except Exception as exc:
            finished_at = utcnow()
            error_msg = str(exc)[:500]
            await db[CONNECTOR_COLLECTION].update_one(
                {"_id": connector_id, "main_id": main_id},
                {
                    "$set": {
                        "directory.last_sync_at": finished_at,
                        "directory.last_sync_status": "failed",
                        "directory.last_sync_error": error_msg,
                    }
                },
            )
            await db[SYNC_RUN_COLLECTION].insert_one(
                {
                    "_id": run_id,
                    "main_id": main_id,
                    "connector_id": connector_id,
                    "provider": provider,
                    "trigger": trigger,
                    "operator": operator,
                    "status": "failed",
                    "error": error_msg,
                    "stats": stats,
                    "started_at": started_at,
                    "finished_at": finished_at,
                }
            )
            raise
