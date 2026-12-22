"""Prove legacy recovery with real Mongo IDs and a shared workspace."""
import asyncio
import json
from unittest.mock import Mock

from bson import ObjectId
import pytest

from app.execution_isolation import task_audit, task_lifecycle, task_reconciliation
from app.execution_isolation.personal_space import bind_script_task
from app.execution_isolation.script_backend import task_key, task_workspace


@pytest.mark.parametrize("legacy", [True, False])
def test_reconcile_only_after_resume_finishes(real_mongo_db, tmp_path, monkeypatch, legacy):
    db = real_mongo_db.db
    monkeypatch.setenv("MOVO_SANDBOX_MANAGER_URL", "http://manager")
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setattr(task_reconciliation, "get_db", lambda: db)
    monkeypatch.setattr(task_audit, "get_db", lambda: db)
    manager = Mock()
    monkeypatch.setattr(task_audit, "_manager_action", manager)
    storage = Mock()
    storage.upload_bytes_with_path.return_value = ("signed", "audit.zip")
    monkeypatch.setattr(task_audit, "AliyunOSSUploader", lambda: storage)
    session = ObjectId()
    mid = "desktop-msg-id"
    bind_script_task(mid, "tenant", "user", str(session))
    root = task_workspace(mid)
    if legacy:
        (root / ".binding.json").unlink()
    (root / "work").mkdir()
    (root / "work/result.txt").write_text("report")
    leases = tmp_path / ".manager-state/script-task-leases.json"
    leases.parent.mkdir()
    leases.write_text(json.dumps({task_key(mid): {"clean": False}}))

    async def run():
        await db.agent_kernel_bindings.insert_one({
            "tenant_id": "tenant", "user_id": "user", "conversation_id": str(session),
            "execution_location": "desktop", "active_turn": {"status": "completed", "message_id": mid},
        })
        await db.chat_messages.insert_one({
            "message_id": mid, "session_id": session, "main_id": "tenant", "user_id": "user",
            "role": "assistant", "execution_events": [{"type": "run.completed"}],
        })
        await db.runtime_suspensions.insert_one({"task_id": mid, "status": "resuming"})
        await task_reconciliation.reconcile_tasks()
        await asyncio.gather(*task_lifecycle._workers)
        manager.assert_not_called()
        await db.runtime_suspensions.update_one({"task_id": mid}, {"$set": {"status": "resumed"}})
        await task_reconciliation.reconcile_tasks()
        await asyncio.gather(*task_lifecycle._workers)
        assert manager.call_count == 2
        assert not root.exists()
        row = await db.sandbox_task_audits.find_one({"message_id": mid})
        assert row["object_path"] == "audit.zip" and row["cleanup_pending"] is False

    real_mongo_db.run(run())
