from __future__ import annotations

from pathlib import Path

from app.task_containers import TaskContainers


class EngineFake:
    def __init__(self) -> None:
        self.created = 0
        self.payload = None
        self.executed: list[list[str]] = []
        self.killed = False
        self.removed = False

    def find_compose_service(self, project, service):
        return "proxy"

    def create_outbound_network(self, name):
        return "network"

    def connect_network(self, *args):
        pass

    def create(self, name, payload):
        self.created += 1
        self.payload = payload
        assert payload["HostConfig"]["ReadonlyRootfs"] is True
        assert payload["HostConfig"]["Mounts"][0]["VolumeOptions"]["Subpath"] == "a" * 32 + "/work"
        dependency_root = "/job/home/work" if any(m["Target"] == "/job/home" for m in payload["HostConfig"]["Mounts"]) else "/job/work"
        assert f"HOME={dependency_root}" in payload["Env"]
        assert f"TMPDIR={dependency_root}/tmp" in payload["Env"]
        assert f"NODE_PATH={dependency_root}/.dependencies/node/node_modules:/opt/movo-skill-node-modules" in payload["Env"]
        assert any(value.startswith(f"PATH={dependency_root}/.dependencies/bin:") for value in payload["Env"])
        return "container"

    def start(self, container):
        pass

    def execute(self, container, command, timeout):
        self.executed.append(command)
        return 0, b"ok", b""

    def kill(self, container):
        self.killed = True

    def remove(self, container):
        self.removed = True

    def disconnect_network(self, *args):
        pass

    def remove_network(self, *args):
        pass

    def inspect(self, container):
        return {"Id": container}


def test_task_reuses_one_container_and_freezes_before_disposal(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("MOVO_SANDBOX_RUNTIME_ROOT", str(tmp_path / "runtime"))
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_VOLUME", "workspaces")
    monkeypatch.setenv("MOVO_SANDBOX_SCRIPT_IMAGE", "script:test")
    task_id = "a" * 32
    for call_id in ("b" * 32, "c" * 32):
        call = tmp_path / task_id / "work" / "calls" / call_id
        call.mkdir(parents=True)
        for filename in ("runner.py", "plugin.py", "stdin.json"):
            (call / filename).write_text("{}")
    engine = EngineFake()
    tasks = TaskContainers(engine)
    assert (tmp_path / ".manager-state" / "script-task-leases.json").is_file()
    assert tasks.execute(task_id, "b" * 32)["stdout"] == "ok"
    assert tasks.execute(task_id, "c" * 32)["stdout"] == "ok"
    assert engine.payload["HostConfig"]["PidsLimit"] == 128
    assert engine.payload["HostConfig"]["Init"] is True
    assert engine.created == 1
    assert len(engine.executed) == 2
    restored = TaskContainers(engine)
    restored.freeze(task_id)
    assert engine.killed
    restored.dispose(task_id)
    assert engine.removed


def test_task_mounts_bound_personal_space(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("MOVO_SANDBOX_RUNTIME_ROOT", str(tmp_path / "runtime"))
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_VOLUME", "workspaces")
    monkeypatch.setenv("MOVO_SANDBOX_SCRIPT_IMAGE", "script:test")
    task_id = "a" * 32
    call_id = "b" * 32
    call = tmp_path / task_id / "work" / "calls" / call_id
    call.mkdir(parents=True)
    for filename in ("runner.py", "plugin.py", "stdin.json"):
        (call / filename).write_text("{}")
    (tmp_path / task_id / "personal-space-key").write_text("c" * 64)
    engine = EngineFake()
    TaskContainers(engine).execute(task_id, call_id)
    mounts = engine.payload["HostConfig"]["Mounts"]
    assert next(m for m in mounts if m["Target"] == "/job/home")["VolumeOptions"]["Subpath"] == "personal/" + "c" * 64
    assert any(item.startswith("NODE_PATH=/job/home/work/.dependencies/node/") for item in engine.payload["Env"])


def test_clean_task_is_assigned_once_and_never_recycled(tmp_path, monkeypatch):
    from app.resident_capacity import ResidentCapacity

    class Engine(EngineFake):
        def create(self, name, payload):
            assert payload["Entrypoint"] == ["sleep"]
            assert len(payload["HostConfig"]["Mounts"]) == 1
            self.created += 1
            return name

        def inspect(self, container):
            return {"Image": "base", "State": {"Running": True}}

        def image_id(self, name):
            return "base"

    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_VOLUME", "workspaces")
    monkeypatch.setenv("MOVO_SANDBOX_SCRIPT_IMAGE", "script:test")
    monkeypatch.setenv("MOVO_SANDBOX_CLEAN_SLOTS", "1")
    residents = ResidentCapacity(2)
    engine = Engine()
    tasks = TaskContainers(engine, residents=residents)
    pool = tasks.pool
    pool.refresh()
    assert pool.status()["clean_ready"] == 1
    slot = next(iter(tasks._leases))
    inode = (tmp_path / slot / "work").stat().st_ino
    personal = tmp_path / ("e" * 32)
    personal.mkdir()
    (personal / "personal-space-key").write_text("f" * 64)
    assert not pool.reserve(personal.name, "")
    key = "a" * 32
    assert pool.reserve(key, "")
    assert not pool.reserve("c" * 32, "")
    assert (tmp_path / key / "work").stat().st_ino == inode
    call = tmp_path / key / "work" / "calls" / ("b" * 32)
    call.mkdir(parents=True)
    for filename in ("runner.py", "plugin.py", "stdin.json"):
        (call / filename).write_text("{}")
    assert tasks.execute(key, call.name)["stdout"] == "ok"
    pool.refresh()
    assert engine.created == 1
    assert not tasks._leases[key].reserved_until
    tasks.dispose(key)
    assert residents.status()["resident_containers"] == 0
    pool.refresh()
    assert engine.created == 2
    assert not any((tmp_path / next(iter(tasks._leases)) / "work").iterdir())


def test_personal_warmup_is_private_and_bound_to_one_task(tmp_path, monkeypatch):
    from app.resident_capacity import ResidentCapacity
    from app.task_preparation import prepare_personal
    import pytest

    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_VOLUME", "workspaces")
    monkeypatch.setenv("MOVO_SANDBOX_SCRIPT_IMAGE", "script:test")
    monkeypatch.setenv("MOVO_SANDBOX_CLEAN_SLOTS", "1")
    engine = EngineFake()
    tasks = TaskContainers(engine, residents=ResidentCapacity(3))
    task = "a" * 32
    call = tmp_path / task / "work" / "calls" / ("c" * 32)
    call.mkdir(parents=True)
    marker = tmp_path / task / "personal-space-key"
    marker.write_text("d" * 64)
    prepare_personal(tasks, task, "")
    prepare_personal(tasks, task, "")
    assert engine.created == 1 and tasks.pool.status()["clean_ready"] == 0
    for filename in ("runner.py", "plugin.py", "stdin.json"):
        (call / filename).write_text("{}")
    marker.write_text("b" * 64)
    with pytest.raises(ValueError, match="isolation mismatch"):
        tasks.execute(task, call.name)
    marker.write_text("d" * 64)
    assert tasks.execute(task, call.name)["stdout"] == "ok"
    marker.write_text("f" * 64)
    with pytest.raises(ValueError, match="isolation mismatch"):
        tasks.execute(task, call.name)
    assert engine.created == 1
    tasks.dispose(task)
    assert tasks.residents.status()["resident_containers"] == 0
