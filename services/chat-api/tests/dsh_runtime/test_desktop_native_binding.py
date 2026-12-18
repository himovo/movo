from __future__ import annotations

import asyncio
from dataclasses import dataclass

import pytest
from pydantic import ValidationError

from app.api.endpoints.dsh_chat import DesktopNativeSessionCommitRequest
from app.dsh_runtime.contracts import SessionSpec
from app.dsh_runtime.desktop_binding import DesktopCodeBindingService, DesktopSessionIdentity
from app.dsh_runtime.profile.skills.workflow import compile_workflow_body
from app.governance.position_policy import EffectiveEmployeePolicy


@dataclass
class _Profile:
    tenant_id: str = "tenant-a"
    subject_user_id: str = "user-a"
    model_instance_id: str = "model-a"


class _Profiles:
    async def get(self, version: str) -> _Profile:
        assert version == "rp-a"
        return _Profile()


class _Conversations:
    def __init__(self) -> None:
        self.messages: dict[str, dict] = {}
        self.active: dict | None = None

    async def create(self, **kwargs):
        return {"_id": "conv-native-1", **kwargs}

    async def delete_if_empty(self, *args, **kwargs):
        return None

    async def append_message(self, **kwargs):
        self.messages[kwargs["message_id"]] = {**kwargs, "execution_events": []}
        return self.messages[kwargs["message_id"]]

    async def mark_active_run(self, **kwargs):
        self.active = kwargs


class _Bindings:
    def __init__(self) -> None:
        self.row: dict | None = None
        self.last_turn_metadata: dict | None = None

    async def by_kernel_session(self, *args, **kwargs):
        return self.row

    async def current(self, *args, **kwargs):
        return self.row

    async def create(self, **kwargs):
        self.row = {"binding_id": "akb-native-1", **kwargs}
        return self.row

    async def claim_turn(self, binding_id: str, **kwargs):
        assert self.row is not None and self.row["binding_id"] == binding_id
        self.last_turn_metadata = kwargs.get("turn_metadata")
        self.row["active_turn"] = {"message_id": kwargs["message_id"], "status": "running"}
        return self.row


def test_session_spec_admits_workspace_free_desktop_native_and_rejects_server() -> None:
    native_spec = SessionSpec(
        conversation_id="conv-1",
        tenant_id="tenant-a",
        user_id="user-a",
        profile_version="rp-a",
        preset_id="askai-desktop-native",
        execution_location="desktop",
        workspace_id=None,
    )
    assert native_spec.preset_id == "askai-desktop-native"
    assert native_spec.workspace_id is None

    with pytest.raises(ValidationError, match="requires desktop execution"):
        SessionSpec(
            conversation_id="conv-1",
            tenant_id="tenant-a",
            user_id="user-a",
            profile_version="rp-a",
            preset_id="askai-desktop-native",
            execution_location="server",
        )


def test_desktop_native_commit_contract_forbids_workspace_paths() -> None:
    valid = DesktopNativeSessionCommitRequest.model_validate({
        "runtime_id": "rt-1",
        "kernel_session_id": "dsh-native-1",
        "profile_version": "rp-a",
        "model_instance_id": "model-a",
        "device_id": "dev-1",
        "title": "Research web page",
    })
    assert valid.kernel_session_id == "dsh-native-1"

    with pytest.raises(ValidationError):
        DesktopNativeSessionCommitRequest.model_validate({
            "runtime_id": "rt-1",
            "kernel_session_id": "dsh-native-1",
            "profile_version": "rp-a",
            "model_instance_id": "model-a",
            "device_id": "dev-1",
            "cwd": "/Users/test",
        })


def test_desktop_binding_service_commits_and_runs_native_preset_without_workspace() -> None:
    conversations = _Conversations()
    bindings = _Bindings()
    service = DesktopCodeBindingService(
        conversations, bindings, _Profiles(), kernel_version="0.2.2-rc.2"
    )
    native_identity = DesktopSessionIdentity(
        runtime_id="rt-1",
        kernel_session_id="dsh-native-1",
        dsh_workspace_id="",
        profile_version="rp-a",
        model_instance_id="model-a",
        device_id="dev-1",
        source_workspace_id="",
        preset_id="askai-desktop-native",
    )

    committed = asyncio.run(
        service.commit(
            tenant_id="tenant-a",
            user_id="user-a",
            identity=native_identity,
            title="",
        )
    )
    assert committed["preset_id"] == "askai-desktop-native"
    assert committed["dsh_workspace_id"] is None
    assert committed["source_workspace_id"] is None

    preset = asyncio.run(
        service.binding_preset(
            tenant_id="tenant-a",
            user_id="user-a",
            device_id="dev-1",
            kernel_session_id="dsh-native-1",
        )
    )
    assert preset == "askai-desktop-native"

    asyncio.run(
        service.start_turn(
            tenant_id="tenant-a",
            user_id="user-a",
            device_id="dev-1",
            kernel_session_id="dsh-native-1",
            text="Open dashboard",
            message_id="msg-1",
        )
    )
    assert bindings.last_turn_metadata == {"source": "desktop_dsh_native", "initiator_user_id": "user-a"}


def test_workflow_compiler_and_policy_support_native_browser_and_cua_nodes() -> None:
    body, refs = compile_workflow_body(
        {
            "name": "Cross-App Automation",
            "skill_contract": {
                "structure": {
                    "workflow_nodes": [
                        {
                            "id": "n1",
                            "type": "browser_automation",
                            "title": "Collect metrics from dashboard",
                        },
                        {
                            "id": "n2",
                            "type": "computer_use",
                            "title": "Paste summary into desktop client",
                        },
                    ]
                }
            },
        },
        tools=(),
        style_refs={},
    )
    assert refs == ("dsh.browser_use@v1", "dsh.computer_use@v1")
    assert "mcp__chrome-devtools-mcp__*" in body
    assert "ask_user_question" in body
    assert "cua" in body

    denied_policy = EffectiveEmployeePolicy(
        tenant_id="t1", user_id="u1", capabilities={"browser_automation": False}
    )
    allowed_policy = EffectiveEmployeePolicy(
        tenant_id="t1", user_id="u1", capabilities={"browser_automation": True}
    )
    assert denied_policy.allows_internal("dsh.browser_use@v1") is False
    assert denied_policy.allows_internal("dsh.computer_use@v1") is False
    assert allowed_policy.allows_internal("dsh.browser_use@v1") is True
    assert allowed_policy.allows_internal("dsh.computer_use@v1") is True
