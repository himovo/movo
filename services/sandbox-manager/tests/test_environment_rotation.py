import pytest

from app.task_containers import TaskContainers
from app.resident_capacity import ResidentCapacity
from test_task_containers import EngineFake

KEY = "a" * 32
CALL = "b" * 32
A, B = "a" * 64, "b" * 64


class Engine(EngineFake):
    def create(self, name, payload):
        self.created += 1
        self.payload = payload
        return str(self.created)


class Images:
    def ready_image(self, digest):
        return "shared-image"


@pytest.fixture
def manager(tmp_path, monkeypatch):
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("MOVO_SANDBOX_RUNTIME_ROOT", str(tmp_path / "runtime"))
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_VOLUME", "workspaces")
    monkeypatch.setenv("MOVO_SANDBOX_SCRIPT_IMAGE", "base")
    for digest in (A, B):
        (tmp_path / "skill-cache" / digest).mkdir(parents=True)
    call = tmp_path / KEY / "work" / "calls" / CALL
    call.mkdir(parents=True)
    for filename in ("runner.py", "plugin.py", "stdin.json"):
        (call / filename).write_text("{}")
    return TaskContainers(Engine(), Images(), residents=ResidentCapacity(1))


def test_switch_and_restore(manager):
    root = manager.root / KEY
    (root / "skill-digest").write_text(B)
    (root / "personal-space-key").write_text(A)
    (root / "work" / "result").write_text("retained")
    for digest, count, transition in [
        ("", 1, "created"), (A, 2, "switched"), (A, 2, "reused"),
        (B, 3, "switched"), ("", 4, "switched"),
    ]:
        result = manager.execute(KEY, CALL, digest=digest)
        assert result["environment_receipt"] == {"digest": digest, "transition": transition}
        assert manager.engine.created == count
        assert manager.residents.status()["resident_containers"] == 1
        mounts = manager.engine.payload["HostConfig"]["Mounts"]
        assert mounts[1]["VolumeOptions"]["Subpath"] == "personal/" + A
        assert len(mounts) == (4 if digest else 2)
        if digest:
            assert mounts[2]["VolumeOptions"]["Subpath"] == "skill-cache/" + digest
            assert mounts[3]["VolumeOptions"]["Subpath"] == KEY + "/environments/" + digest
            assert "HOME=/job/environment" in manager.engine.payload["Env"]
        assert (root / "work" / "result").read_text() == "retained"
    restored = TaskContainers(manager.engine, Images(), residents=ResidentCapacity(1))
    restored.execute(KEY, CALL, digest=A)
    restored.freeze(KEY)
    with pytest.raises(RuntimeError, match="finalizing"):
        restored.execute(KEY, CALL, digest=B)
    restored.dispose(KEY)
    assert restored.residents.status()["resident_containers"] == 0


def test_invalid_environment_retains_lease(manager):
    manager.execute(KEY, CALL, digest=A)
    with pytest.raises(ValueError):
        manager.execute(KEY, CALL, digest="c" * 64)
    (manager.root / KEY / "personal-space-key").write_text(B)
    with pytest.raises(ValueError, match="isolation"):
        manager.execute(KEY, CALL, digest=B)
    assert manager.engine.created == 1
    assert manager.residents.status()["resident_containers"] == 1


def test_failed_replacement_can_retry_without_capacity_leak(manager, monkeypatch):
    manager.execute(KEY, CALL, digest=A)
    with monkeypatch.context() as patch:
        def fail(*args):
            raise RuntimeError("container start failed")
        patch.setattr(manager.engine, "start", fail)
        with pytest.raises(RuntimeError, match="start failed"):
            manager.execute(KEY, CALL, digest=B)
    assert len(manager.engine.executed) == 1
    assert manager.residents.status()["resident_containers"] == 0
    manager.execute(KEY, CALL, digest=A)
    assert len(manager.engine.executed) == 2


def test_concurrent_requests_keep_call_identity(manager):
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(3) as pool:
        digests = [A, B, "", A, B]
        results = list(pool.map(lambda d: manager.execute(KEY, CALL, digest=d), digests))
    assert [r["image_ref"] for r in results] == ["shared-image", "shared-image", "base", "shared-image", "shared-image"]
    assert len(manager.engine.executed) == len(digests)


def test_freeze_before_first_container_blocks_late_dispatch(manager):
    manager.freeze(KEY)
    with pytest.raises(RuntimeError, match="finalizing"):
        manager.execute(KEY, CALL, digest=A)
    assert manager.engine.created == 0
    assert manager.residents.status()["resident_containers"] == 0


def test_http_requires_explicit_digest_and_ignores_old_marker(manager, monkeypatch):
    from fastapi.testclient import TestClient
    from app import main

    monkeypatch.setenv("MOVO_SANDBOX_MANAGER_TOKEN", A)
    monkeypatch.setattr(main, "tasks", lambda: manager)
    client = TestClient(main.app)
    url = "/v2/script-task-calls"
    headers = {"Authorization": "Bearer " + A}
    body = {"task_id": KEY, "call_id": CALL}
    (manager.root / KEY / "skill-digest").write_text(B)
    assert client.post(url, headers=headers, json=body).status_code == 422
    assert client.post(url, json={**body, "digest": ""}).status_code == 401
    for digest in (A, "", B):
        response = client.post(url, headers=headers, json={**body, "digest": digest})
        assert response.status_code == 200, response.text
        assert manager._leases[KEY].skill_digest == digest


@pytest.mark.parametrize("version", ["v1", "v2"])
def test_timeout_releases_container_preserves_work_and_allows_next_call(manager, monkeypatch, version):
    import httpx
    from fastapi.testclient import TestClient
    from app import main
    from app.docker_engine import DockerEngine

    monkeypatch.setenv("MOVO_SANDBOX_MANAGER_TOKEN", A)
    monkeypatch.setattr(main, "tasks", lambda: manager)
    client = TestClient(main.app)
    url = f"/{version}/script-task-calls"
    headers = {"Authorization": "Bearer " + A}
    body = {"task_id": KEY, "call_id": CALL}
    if version == "v2":
        body["digest"] = ""

    checkpoint = manager.root / KEY / "work" / "checkpoint"
    def docker(request):
        if request.url.path.endswith("/exec"):
            return httpx.Response(201, json={"Id": "test"})
        assert request.url.path == "/exec/test/start"
        checkpoint.write_text("saved")
        raise httpx.ReadTimeout("private transport details")

    with monkeypatch.context() as patch, httpx.Client(
        base_url="http://docker", transport=httpx.MockTransport(docker)
    ) as transport:
        patch.setattr(manager.engine, "client", transport, raising=False)
        patch.setattr(manager.engine, "request", DockerEngine.request.__get__(manager.engine), raising=False)
        patch.setattr(manager.engine, "execute", DockerEngine.execute.__get__(manager.engine))
        response = client.post(url, headers=headers, json=body)
        assert response.status_code == 504
        assert response.json()["detail"] == {"code": "SCRIPT_EXECUTION_TIMEOUT", "timeout_seconds": 70}
    assert manager.engine.removed and KEY not in manager._leases
    assert manager.residents.status()["resident_containers"] == 0
    assert checkpoint.read_text() == "saved"
    assert client.post(url, headers=headers, json=body).status_code == 200
    assert manager.engine.created == 2
