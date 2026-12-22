import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId

from app.execution_isolation import task_audit, task_lifecycle as life, task_reconciliation as scan
from app.execution_isolation.personal_space import bind_script_task
from app.execution_isolation.script_backend import script_workspace, task_workspace


async def sweep():
    await scan.reconcile_tasks()
    await asyncio.gather(*life._workers)


@pytest.fixture
def task(tmp_path, monkeypatch):
    monkeypatch.setenv("MOVO_SANDBOX_MANAGER_URL", "http://manager")
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    session = str(ObjectId())
    bind_script_task("m", "tenant", "user", session)
    root = task_workspace("m")
    (root / "work").mkdir()
    (root / "work/result").write_text("saved")
    events = []
    row = {}
    class Storage:
        def upload_bytes_with_path(self, *args):
            events.append("upload")
            return "signed", "path"
    class Collection:
        async def find_one(self, *args):
            return row
        async def update_one(self, query, update, **kwargs):
            row.update(update["$set"])
    monkeypatch.setattr(task_audit, "get_db", lambda: SimpleNamespace(sandbox_task_audits=Collection()))
    monkeypatch.setattr(task_audit, "AliyunOSSUploader", Storage)
    monkeypatch.setattr(task_audit, "_manager_action",
                        lambda mid, freeze: events.append("freeze" if freeze else "release"))
    return root, events, row, dict(message_id="m", tenant_id="tenant", user_id="user",
                                   conversation_id=session, status="completed")


@pytest.mark.parametrize("status", ["completed", "failed", "cancelled"])
def test_restart_replays_terminal_once(task, status):
    root, events, row, data = task
    data["status"] = status
    asyncio.run(life.register_terminal(**data))
    asyncio.run(life.register_terminal(**data))
    async def run():
        await asyncio.gather(sweep(), sweep())
    asyncio.run(run())
    assert events == ["freeze", "release", "upload"]
    assert row["status"] == status and not row["cleanup_pending"]
    assert "work/result" in {f["path"] for f in row["files"]}
    assert not root.exists()


def test_archive_retry_without_resident(task, monkeypatch):
    root, events, row, data = task
    asyncio.run(life.register_terminal(**data))
    with monkeypatch.context() as patch:
        patch.setattr(task_audit, "AliyunOSSUploader", lambda: 1/0)
        asyncio.run(sweep())
    assert events == ["freeze", "release"]
    assert (root / "work/result").read_text() == "saved"
    asyncio.run(sweep())
    assert not root.exists() and row["object_path"] == "path"
    assert events == ["freeze", "release", "upload"]


def test_terminal_waits_for_output_collection(task):
    root, events, _, data = task
    with script_workspace("m"):
        asyncio.run(life.register_terminal(**data))
        asyncio.run(sweep())
        assert not events
    with pytest.raises(RuntimeError, match="finalizing"):
        with script_workspace("m"):
            pytest.fail("late call admitted")
    asyncio.run(sweep())
    assert not root.exists()


def test_wrong_owner_and_suspension(task):
    root, events, _, data = task
    assert not asyncio.run(life.register_terminal(**dict(data, status="suspended")))
    with pytest.raises(ValueError, match="ownership"):
        asyncio.run(life.register_terminal(**dict(data, user_id="other")))
    assert not events and not (root / life.INTENT).exists()


@pytest.mark.parametrize("guard", ["active", "suspended", "missing", "terminal"])
def test_legacy_desktop_recovery(task, monkeypatch, guard):
    root, events, _, data = task
    class Bindings:
        async def find(self, *args):
            yield dict(data, active_turn={"message_id": "m", "status": "completed"})
    def collection(value):
        return SimpleNamespace(find_one=AsyncMock(return_value=value))
    db = SimpleNamespace(agent_kernel_bindings=Bindings(),
                         chat_messages=collection({"execution_events": [] if guard == "missing" else
                                                    [{"type": "run.completed"}]}),
                         chat_sessions=collection(guard == "active"),
                         runtime_suspensions=collection(guard == "suspended"))
    monkeypatch.setattr(scan, "get_db", lambda: db)
    leases = root.parent / ".manager-state/script-task-leases.json"
    leases.parent.mkdir()
    leases.write_text(json.dumps({root.name: {}}))
    signal = root.parent / ".resident-pressure"
    signal.touch()
    assert scan.take_pressure_signal() and not scan.take_pressure_signal()
    asyncio.run(sweep())
    assert bool(events) == (guard == "terminal")
    assert root.exists() == (guard != "terminal")


@pytest.mark.parametrize("status", ["completed", "cancelled", "failed"])
def test_desktop_projection_releases_task(task, monkeypatch, status):
    from app.dsh_runtime import desktop_binding as desktop
    root, events, row, data = task
    binding = dict(data, binding_id="binding", execution_location="desktop", device_id="device",
                   active_turn={"message_id": "m", "status": "running"})
    bindings = AsyncMock()
    bindings.by_kernel_session.return_value = binding
    conversations = AsyncMock()
    conversations.message.return_value = {"execution_events": []}
    monkeypatch.setattr(desktop, "finish_memory", AsyncMock())
    service = desktop.DesktopCodeBindingService(conversations, bindings, None, kernel_version="v")
    scope = dict(tenant_id="tenant", user_id="user", device_id="device", kernel_session_id="k")

    async def run():
        await service.project_events(**scope, message_id="m", events=[{"id":"start", "type":"run.started"}])
        assert not events and not (root / life.INTENT).exists()
        if status == "cancelled":
            await service.cancel_turn(**scope, reason="stop")
        else:
            await service.project_events(**scope, message_id="m", events=[{"id":"end", "type":"run."+status}])
        await asyncio.gather(*life._workers)

    asyncio.run(run())
    assert row["status"] == status
    assert events == ["freeze", "release", "upload"] and not root.exists()


def test_capacity_pressure_releases_other_task_during_upload(task, monkeypatch):
    root, events, _, data = task
    second = task_workspace("other")
    (second / "work").mkdir(parents=True)

    async def run():
        started, resume = asyncio.Event(), asyncio.Event()
        upload = task_audit.finalize_task_audit

        async def stalled(**kwargs):
            started.set()
            await resume.wait()
            return await upload(**kwargs)

        monkeypatch.setattr(task_audit, "finalize_task_audit", stalled)
        await life.register_terminal(**data)
        life.schedule_terminal("m")
        await asyncio.wait_for(started.wait(), 3)
        await life.register_terminal(**dict(data, message_id="other"))
        await scan.reconcile_tasks(pressure=True)
        for _ in range(100):
            if (second / life.RELEASED).exists():
                break
            await asyncio.sleep(.01)
        assert events == ["freeze", "release"] * 2
        assert (root / "work/result").exists()
        resume.set()
        await asyncio.gather(*life._workers)
        assert not root.exists() and not second.exists()

    asyncio.run(run())


def test_oversized_archive_stays_on_volume_and_reports_backlog(task, monkeypatch, caplog):
    import os
    root, events, _, data = task
    monkeypatch.setattr(task_audit, "MAX_AUDIT_BYTES", 1)
    asyncio.run(life.register_terminal(**data))
    asyncio.run(sweep())
    assert events == ["freeze", "release"]
    os.utime(root / life.INTENT, (1, 1))
    asyncio.run(sweep())
    assert "Sandbox archives pending over 5 minutes" in caplog.text
    assert (root / "work/result").read_text() == "saved"
    assert events == ["freeze", "release"]


def test_release_error_recovered_after_restart(task, monkeypatch):
    root, events, row, data = task
    asyncio.run(life.register_terminal(**data))
    with monkeypatch.context() as patch:
        def fail(mid, *, freeze):
            raise RuntimeError("manager unavailable")
        patch.setattr(task_audit, "_manager_action", fail)
        asyncio.run(sweep())
    assert not events and (root / life.INTENT).exists()
    asyncio.run(sweep())
    assert events == ["freeze", "release", "upload"]
    assert not root.exists() and row["object_path"] == "path"
