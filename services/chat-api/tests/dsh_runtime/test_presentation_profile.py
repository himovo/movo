"""The deployment prompt is installed before DSH creates a Runtime."""

import asyncio
import json

import pytest

from app.dsh_runtime.presentation_profile import PresentationProfileProvisioner
from app.dsh_runtime.presentation_prompt import PRESENTATION_VERSION
from app.dsh_runtime.profile.compiler import ModelProfileCompiler
from app.dsh_runtime.profile.runtime_storage import RuntimeStorageLocator
from app.dsh_runtime.profile import storage_ownership
from app.dsh_runtime.runtime_coordinator import RuntimeCoordinator


@pytest.fixture(autouse=True)
def isolated_profile_ownership(monkeypatch):
    monkeypatch.setattr(storage_ownership.os, "chown", lambda *_args: None)


def test_provisions_system_prompt_patch(tmp_path):
    key = "tenant:example:profile:v1"
    provisioner = PresentationProfileProvisioner(tmp_path)
    provisioner.ensure(key)
    path = tmp_path / RuntimeStorageLocator._digest(key) / "host-profile-home" / "cordis.patch.yml"
    patch = json.loads(path.read_text())
    assert patch[0]["id"] == "system-prompt"
    assert "movo-visual" in patch[0]["config"]["personaSuffix"]
    assert "checklist" in patch[0]["config"]["personaSuffix"]
    provisioner.ensure(key)


def test_does_not_replace_unmanaged_patch(tmp_path):
    key = "tenant:example:profile:v1"
    path = tmp_path / RuntimeStorageLocator._digest(key) / "host-profile-home" / "cordis.patch.yml"
    path.parent.mkdir(parents=True)
    path.write_text("[]\n")
    with pytest.raises(RuntimeError, match="not MOVO-managed"):
        PresentationProfileProvisioner(tmp_path).ensure(key)
    assert path.read_text() == "[]\n"


def test_profile_directory_handoff_on_create_and_reuse(tmp_path, monkeypatch):
    key = "tenant:example:profile:v1"
    domain = tmp_path / RuntimeStorageLocator._digest(key)
    profile_home = domain / "host-profile-home"
    handoffs = []
    monkeypatch.setattr(storage_ownership.sys, "platform", "linux")
    monkeypatch.setattr(storage_ownership.os, "chown", lambda path, uid, gid: handoffs.append((path, uid, gid)))
    provisioner = PresentationProfileProvisioner(tmp_path)

    provisioner.ensure(key)
    provisioner.ensure(key)

    expected_handoffs = [
        (domain, 1000, 1000),
        (profile_home, 1000, 1000),
        (domain, 1000, 1000),
        (profile_home, 1000, 1000),
    ]
    if domain.stat().st_uid == 1000:
        assert handoffs == []
    else:
        assert handoffs == expected_handoffs


def test_prompt_revision_changes_runtime_execution_contract():
    class Catalog:
        async def resolve(self, tenant_id, model_instance_id):
            return (
                {"_id": "model", "main_id": tenant_id, "model_name": "example", "status": "active", "capabilities": ["chat"]},
                {"_id": "provider", "provider_type": "openai_compatible", "status": "active"},
            )

    current = asyncio.run(ModelProfileCompiler(Catalog()).compile(tenant_id="example"))
    historical = current.model_copy(update={"presentation_version": ""})
    assert current.presentation_version == PRESENTATION_VERSION
    assert current.execution_payload() != historical.execution_payload()
    assert not historical.is_execution_compatible_with(current)


def test_provisions_before_runtime_discovery(tmp_path):
    key = RuntimeCoordinator.isolation_key("example", "v1")
    path = tmp_path / RuntimeStorageLocator._digest(key) / "host-profile-home" / "cordis.patch.yml"

    class Gateway:
        async def discover_runtime(self, **kwargs):
            assert kwargs["isolation_key"] == key
            assert path.is_file()
            return "existing-runtime"

    coordinator = RuntimeCoordinator(Gateway(), None, presentation_profile=PresentationProfileProvisioner(tmp_path))
    assert asyncio.run(coordinator.ensure_runtime(tenant_id="example", profile_version="v1")) == "existing-runtime"
