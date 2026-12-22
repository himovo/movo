"""Reconcile persisted terminal intents and legacy desktop leases."""
import json
import logging
import os
import shutil
import time
from pathlib import Path

from bson import ObjectId

from app.core.db import get_db
from .script_backend import container_backend_enabled, task_key
from .task_lifecycle import INTENT, RELEASED, TERMINAL, register_terminal, schedule_workspace

LOG = logging.getLogger(__name__)


def workspace_root():
    return Path(os.environ.get("MOVO_SANDBOX_WORKSPACE_ROOT", "/workspaces"))


def take_pressure_signal():
    if container_backend_enabled():
        try:
            (workspace_root() / ".resident-pressure").unlink()
            return True
        except FileNotFoundError:
            pass
    return False


async def recover_desktop(root, keys):
    # Older deployments have only hashed leases and no terminal intents.
    # A finished binding alone is insufficient for suspended turns.
    db = get_db()
    query = {"execution_location": "desktop", "active_turn.status": {"$in": sorted(TERMINAL)}}
    identities = []
    for key in keys:
        path = root / key / ".binding.json"
        if not path.is_file():
            break  # Legacy tasks lack the indexed lookup fields.
        data = json.loads(path.read_text())
        identities.append({k: data[k] for k in ("tenant_id", "user_id", "conversation_id")})
    else:
        query["$or"] = identities
    fields = {"tenant_id": 1, "user_id": 1, "conversation_id": 1,
              "active_turn.message_id": 1, "active_turn.status": 1}
    async for binding in db.agent_kernel_bindings.find(query, fields):
        turn = binding["active_turn"]
        mid = turn.get("message_id")
        if not mid or task_key(mid) not in keys:
            continue
        user = binding["user_id"]
        session = binding["conversation_id"]
        status = turn["status"]
        if not ObjectId.is_valid(session):
            continue
        message = await db.chat_messages.find_one(
            {"message_id": mid, "user_id": user, "session_id": ObjectId(session),
             "main_id": binding["tenant_id"], "role": "assistant"},
            {"execution_events.type": 1})
        events = (message or {}).get("execution_events") or []
        last = next((e.get("type") for e in reversed(events)
                     if str(e.get("type")).startswith("run.")), None)
        if last != "run." + status:
            continue
        if await db.chat_sessions.find_one({"_id": ObjectId(session), "active_run.message_id": mid}, {"_id": 1}):
            continue
        if await db.runtime_suspensions.find_one({
            "$or": [{"task_id": mid}, {"run_id": mid}, {"message_id": mid}],
            "status": {"$in": ["suspended", "ready", "resuming", "resume_failed"]},
        }, {"_id": 1}):
            continue
        if not (root / task_key(mid) / "personal-space-key").is_file():
            continue
        if await register_terminal(message_id=mid, tenant_id=binding["tenant_id"],
                                   user_id=user, conversation_id=session, status=status):
            schedule_workspace(root / task_key(mid))
        keys.discard(task_key(mid))
        if not keys:
            break


async def reconcile_tasks(*, pressure=False):
    if not container_backend_enabled():
        return
    root = workspace_root()
    leases = root / ".manager-state" / "script-task-leases.json"
    overdue = 0
    for path in root.glob("*/" + INTENT):
        try:
            released = (path.parent / RELEASED).is_file()
            if released and time.time() - path.stat().st_mtime > 300:
                overdue += 1
            if not pressure or not released:
                schedule_workspace(path.parent)
        except FileNotFoundError:
            continue  # Another worker completed cleanup.
    if overdue and not pressure:
        LOG.warning("Sandbox archives pending over 5 minutes: %d; free bytes: %d",
                    overdue, shutil.disk_usage(root).free)
    if leases.is_file():
        try:
            rows = json.loads(leases.read_text())
            missing = {k for k, v in rows.items() if not v.get("clean") and not v.get("reserved_until")
                       and not (root / k / INTENT).exists()}
            if missing:
                await recover_desktop(root, missing)
        except Exception:
            LOG.exception("Desktop lease reconciliation failed")
