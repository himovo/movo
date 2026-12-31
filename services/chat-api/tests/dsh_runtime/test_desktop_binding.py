from __future__ import annotations

import asyncio
from dataclasses import dataclass

import pytest

from app.dsh_runtime.desktop_binding import DesktopCodeBindingService, DesktopSessionIdentity


@dataclass
class Profile:
    tenant_id: str = "tenant-a"
    subject_user_id: str = "user-a"
    model_instance_id: str = "model-a"


class Profiles:
    async def get(self, version):
        assert version == "rp-a"
        return Profile()


class Conversations:
    def __init__(self): self.deleted, self.messages, self.active, self.projection, self.pending_count = [], {}, None, None, 0
    async def create(self, **kwargs): return {"_id": "conversation-a", **kwargs}
    async def delete_if_empty(self, conversation_id, **kwargs): self.deleted.append((conversation_id, kwargs))
    async def append_message(self, **kwargs):
        self.messages[kwargs["message_id"]] = {**kwargs, "execution_events": []}
        return self.messages[kwargs["message_id"]]
    async def mark_active_run(self, **kwargs): self.active = kwargs
    async def message(self, message_id, **kwargs): return self.messages.get(message_id)
    async def update_assistant_projection(self, **kwargs):
        self.projection = kwargs
        self.messages[kwargs["message_id"]].update(content=kwargs["content"], execution_events=kwargs["execution_events"])
    async def clear_active_run(self, **kwargs): self.active = None
    async def set_pending_approval_count(self, **kwargs): self.pending_count = kwargs["count"]


class Bindings:
    def __init__(self, existing=None, fail=False): self.existing, self.fail, self.created, self.finished, self.cursor = existing, fail, None, None, 0
    async def by_kernel_session(self, *args, **kwargs): return self.existing
    async def current(self, *args, **kwargs): return self.existing
    async def create(self, **kwargs):
        self.created = kwargs
        if self.fail: raise RuntimeError("insert failed")
        return {"binding_id": "binding-a", **kwargs}
    async def claim_turn(self, binding_id, **kwargs):
        self.existing["active_turn"] = {"message_id": kwargs["message_id"], "status": "running",
                                        "turn_metadata": kwargs["turn_metadata"]}
        return self.existing
    async def finish_turn(self, binding_id, **kwargs):
        self.finished = kwargs
        if self.existing.get("active_turn", {}).get("message_id") == kwargs["message_id"]:
            self.existing["active_turn"]["status"] = kwargs["status"]
    async def advance_cursor(self, binding_id, cursor): self.cursor = cursor
    async def update_runtime(self, binding_id, **kwargs): self.existing["runtime_id"] = kwargs["runtime_id"]


def identity() -> DesktopSessionIdentity:
    return DesktopSessionIdentity(
        runtime_id="runtime-local", kernel_session_id="session-a", dsh_workspace_id="workspace-a",
        profile_version="rp-a", model_instance_id="model-a", device_id="device-a",
        source_workspace_id="workspace-a",
    )


def test_desktop_binding_commits_all_immutable_fields_without_a_path() -> None:
    async def run():
        bindings = Bindings()
        row = await DesktopCodeBindingService(
            Conversations(), bindings, Profiles(), kernel_version="0.1.0-rc.6"
        ).commit(tenant_id="tenant-a", user_id="user-a", identity=identity(), title="Fix bug")
        assert row["execution_location"] == "desktop"
        assert row["preset_id"] == "code"
        assert row["dsh_workspace_id"] == "workspace-a"
        assert not any("path" in key or "cwd" in key for key in bindings.created)
    asyncio.run(run())


def test_desktop_binding_is_idempotent_and_rejects_identity_switch() -> None:
    existing = {
        "binding_id": "binding-a", "conversation_id": "conversation-a", "runtime_id": "runtime-local",
        "kernel_session_id": "session-a", "dsh_workspace_id": "workspace-a", "profile_version": "rp-a",
        "model_instance_id": "model-a", "device_id": "device-a", "preset_id": "code",
        "execution_location": "desktop",
        "source_workspace_id": "workspace-a", "git_branch": None, "base_commit": None, "worktree": False,
    }
    async def run():
        service = DesktopCodeBindingService(Conversations(), Bindings(existing), Profiles(), kernel_version="v")
        assert await service.commit(tenant_id="tenant-a", user_id="user-a", identity=identity(), title="x") is existing
        bad = DesktopSessionIdentity(**{**identity().__dict__, "dsh_workspace_id": "workspace-b"})
        with pytest.raises(ValueError, match="another immutable identity"):
            await service.commit(tenant_id="tenant-a", user_id="user-a", identity=bad, title="x")
    asyncio.run(run())


def test_desktop_binding_compensates_empty_conversation_when_insert_fails() -> None:
    async def run():
        conversations = Conversations()
        with pytest.raises(RuntimeError, match="insert failed"):
            await DesktopCodeBindingService(
                conversations, Bindings(fail=True), Profiles(), kernel_version="v"
            ).commit(tenant_id="tenant-a", user_id="user-a", identity=identity(), title="x")
        assert conversations.deleted[0][0] == "conversation-a"
    asyncio.run(run())


def test_desktop_turn_projection_persists_ordered_v3_history_and_terminal_state(monkeypatch) -> None:
    from unittest.mock import AsyncMock
    prepare, finish = AsyncMock(), AsyncMock()
    monkeypatch.setattr("app.dsh_runtime.desktop_binding.prepare_memory", prepare)
    monkeypatch.setattr("app.dsh_runtime.desktop_terminal.finish_memory", finish)
    async def run():
        existing = {
            "binding_id": "binding-a", "conversation_id": "conversation-a",
            "kernel_session_id": "session-a", "device_id": "device-a",
            "execution_location": "desktop", "active_turn": None,
        }
        conversations, bindings = Conversations(), Bindings(existing)
        service = DesktopCodeBindingService(conversations, bindings, Profiles(), kernel_version="v")
        await service.start_turn(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a",
            kernel_session_id="session-a", text="fix it", message_id="desktop-msg-a", reasoning_level="low",
            local_files=[{"name": "sales.csv", "size": 31}],
        )
        assert existing["active_turn"]["turn_metadata"]["local_attachments"] is True
        assert existing["active_turn"]["turn_metadata"]["reasoning_level"] == "low"
        await service.project_events(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a",
            kernel_session_id="session-a", message_id="desktop-msg-a", events=[
                {"v": 3, "event_id": "approval", "id": "approval", "ts": 1, "type": "item.started", "item_kind": "approval", "item_id": "approval-a", "revision": 1, "stream_seq": 1, "stream_seq_end": 1, "payload": {"source": "dsh-local"}},
            ],
        )
        assert conversations.pending_count == 1
        prepare.assert_awaited_once_with(existing, "user-a", "fix it", "desktop-msg-a")
        finish.assert_not_awaited()
        events = [
            {"v": 3, "event_id": "e2", "id": "e2", "ts": 2, "type": "item.completed", "item_kind": "final_answer", "item_id": "a", "revision": 2, "stream_seq": 2, "stream_seq_end": 2, "payload": {"text": "done"}},
            {"v": 3, "event_id": "e1", "id": "e1", "ts": 1, "type": "run.started", "revision": 1, "stream_seq": 1, "stream_seq_end": 1, "payload": {}},
            {"v": 3, "event_id": "approval-done", "id": "approval-done", "ts": 2, "type": "item.completed", "item_kind": "approval", "item_id": "approval-a", "revision": 2, "stream_seq": 2, "stream_seq_end": 2, "payload": {"outcome": "allowed-once"}},
            {"v": 3, "event_id": "e3", "id": "e3", "ts": 3, "type": "run.completed", "revision": 3, "stream_seq": 3, "stream_seq_end": 3, "payload": {}},
        ]
        result = await service.project_events(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a",
            kernel_session_id="session-a", message_id="desktop-msg-a", events=events,
        )
        assert result == {"cursor": 3, "terminal": True}
        finish.assert_awaited_once_with(existing, "completed")
        assert conversations.projection["content"] == "done"
        assert [event["event_id"] for event in conversations.projection["execution_events"]] == ["approval", "e1", "approval-done", "e2", "e3"]
        assert bindings.finished["status"] == "completed"
        assert conversations.active is None
        assert conversations.pending_count == 0
    asyncio.run(run())


def test_desktop_projection_never_uses_unclassified_deltas_as_answer() -> None:
    events = [
        {"type": "item.delta", "item_kind": "final_answer", "payload": {"text": "Inspecting files."}},
        {"type": "item.completed", "item_kind": "commentary", "payload": {"text": "Inspecting files."}},
    ]
    assert DesktopCodeBindingService._final_content(events) == ""
    events.append({"type": "item.completed", "item_kind": "final_answer", "payload": {"text": "Summary."}})
    assert DesktopCodeBindingService._final_content(events) == "Summary."


def test_desktop_cancel_turn_recovers_a_stale_server_running_state_idempotently() -> None:
    async def run():
        existing = {
            "binding_id": "binding-a", "conversation_id": "conversation-a",
            "kernel_session_id": "session-a", "device_id": "device-a",
            "execution_location": "desktop", "active_turn": None,
        }
        conversations, bindings = Conversations(), Bindings(existing)
        service = DesktopCodeBindingService(conversations, bindings, Profiles(), kernel_version="v")
        await service.start_turn(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a",
            kernel_session_id="session-a", text="long task", message_id="desktop-msg-stale",
        )
        result = await service.cancel_turn(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a",
            kernel_session_id="session-a", reason="user_cancelled",
        )
        assert result == {"cancelled": True, "already_terminal": False}
        assert bindings.finished == {"message_id": "desktop-msg-stale", "status": "cancelled"}
        assert conversations.projection["execution_events"][-1]["type"] == "run.cancelled"

        result = await service.cancel_turn(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a",
            kernel_session_id="session-a", reason="user_cancelled",
        )
        assert result == {"cancelled": False, "already_terminal": True}
    asyncio.run(run())


def test_desktop_turn_rejects_a_different_device() -> None:
    async def run():
        existing = {"binding_id": "b", "conversation_id": "c", "kernel_session_id": "session-a", "device_id": "device-a", "execution_location": "desktop"}
        service = DesktopCodeBindingService(Conversations(), Bindings(existing), Profiles(), kernel_version="v")
        with pytest.raises(ValueError, match="another desktop device"):
            await service.start_turn(
                tenant_id="tenant-a", user_id="user-a", device_id="device-b",
                kernel_session_id="session-a", text="x", message_id="m",
            )
    asyncio.run(run())


def test_desktop_runtime_rebind_preserves_profile_and_session_identity() -> None:
    async def run():
        existing = {
            "binding_id": "b", "conversation_id": "c", "kernel_session_id": "session-a",
            "device_id": "device-a", "execution_location": "desktop",
            "user_id": "user-a",
            "profile_version": "rp-a", "runtime_id": "runtime-old",
        }
        bindings = Bindings(existing)
        service = DesktopCodeBindingService(Conversations(), bindings, Profiles(), kernel_version="v")
        await service.rebind_runtime(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a",
            conversation_id="c", profile_version="rp-a", runtime_id="runtime-new",
        )
        assert existing["runtime_id"] == "runtime-new"
        with pytest.raises(ValueError, match="Profile changed"):
            await service.rebind_runtime(
                tenant_id="tenant-a", user_id="user-a", device_id="device-a",
                conversation_id="c", profile_version="rp-b", runtime_id="runtime-x",
            )
    asyncio.run(run())


def test_desktop_binding_resolve_requires_original_user() -> None:
    async def run():
        existing = {
            "binding_id": "b", "conversation_id": "c", "kernel_session_id": "session-a",
            "device_id": "device-a", "execution_location": "desktop", "user_id": "user-a",
        }
        service = DesktopCodeBindingService(Conversations(), Bindings(existing), Profiles(), kernel_version="v")
        assert await service.resolve(
            tenant_id="tenant-a", user_id="user-a", device_id="device-a", conversation_id="c",
        ) is existing
        assert await service.resolve(
            tenant_id="tenant-a", user_id="user-b", device_id="device-a", conversation_id="c",
        ) is None

    asyncio.run(run())


def test_desktop_recovery_preserves_terminal_and_rejects_stale_stop(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from app.dsh_runtime.chat_service import DshChatService

    async def run():
        row = dict(binding_id="b", conversation_id="c", kernel_session_id="s", device_id="d",
                   execution_location="desktop", active_turn=None, tenant_id="t", user_id="u")
        c, b = Conversations(), Bindings(row)
        service = DesktopCodeBindingService(c, b, Profiles(), kernel_version="v")
        auth = dict(tenant_id="t", user_id="u")
        owner = dict(**auth, device_id="d", kernel_session_id="s")
        await service.start_turn(**owner, text="first", message_id="desktop-msg-first")
        terminal = dict(type="run.failed", event_id="end", stream_seq=11, ts=1234, v=3)
        c.messages["desktop-msg-first"]["execution_events"] = [terminal]
        await service.cancel_turn(**owner, reason="stop", expected_message_id="desktop-msg-first")
        assert b.finished["status"] == "failed"
        assert c.messages["desktop-msg-first"]["execution_events"] == [terminal]
        c.active = {"message_id": "desktop-msg-first"}
        await service.cancel_turn(**owner, reason="stop")
        assert c.active is None
        await service.start_turn(**owner, text="second", message_id="desktop-msg-next")
        with pytest.raises(ValueError):
            await service.cancel_turn(**owner, reason="stop", expected_message_id="desktop-msg-first")
        assert c.active["message_id"] == "desktop-msg-next"
        b.by_message = AsyncMock(return_value=None)
        chat = SimpleNamespace(_bindings=b, _conversations=c)
        snap = await DshChatService.snapshot(chat, "desktop-msg-first", after_cursor=10, **auth)
        assert not snap["live"] and snap["events"] == [terminal] and snap["next_cursor"] == 11
        assert not (await DshChatService.snapshot(chat, "desktop-msg-first", after_cursor=11, **auth))["events"]
    monkeypatch.setattr("app.dsh_runtime.desktop_terminal.finish_memory", AsyncMock())
    asyncio.run(run())


def test_server_cancel_never_restores_a_desktop_session():
    from unittest.mock import AsyncMock
    from app.dsh_runtime.turn_cancellation import TurnCancellationCoordinator
    from types import SimpleNamespace

    async def run():
        row = dict(execution_location="desktop", active_turn=dict(message_id="a", status="running"))
        c = SimpleNamespace(owned=AsyncMock(return_value={"active_run": {"initiator_user_id": "u", "message_id": "a"}}),
                            message=AsyncMock(return_value={"execution_events": []}))
        runner = SimpleNamespace(_conversations=c, _bindings=Bindings(row), _runtime_coordinator=AsyncMock())
        with pytest.raises(ValueError, match="desktop_cancel_requires_bound_device"):
            await TurnCancellationCoordinator.cancel(runner, "c", tenant_id="t", user_id="u")
        runner._runtime_coordinator.restore.assert_not_awaited()
    asyncio.run(run())


@pytest.mark.parametrize("kind", ["run.failed", "run.cancelled"])
def test_late_terminal_preserves_history_and_advances_past_message_cursor(kind):
    async def run():
        row = dict(binding_id="b", conversation_id="c", device_id="d", execution_location="desktop",
                   active_turn=dict(message_id="desktop-msg-1", status="running"))
        c, b = Conversations(), Bindings(row)
        service = DesktopCodeBindingService(c, b, Profiles(), kernel_version="v")
        history = [dict(event_id=str(i), type="item.completed", stream_seq=i, ts=i) for i in range(1, 101)]
        history[-1].update(stream_seq_end=105, item_kind="final_answer", payload={"text": "keep me"})
        c.messages["desktop-msg-1"] = dict(execution_events=history)
        incoming = [dict(event_id="end", type=kind, stream_seq=1, stream_seq_end=1, ts=500)]
        for _ in range(2):
            result = await service.project_events(tenant_id="t", user_id="u", device_id="d", kernel_session_id="s",
                                                  message_id="desktop-msg-1", events=incoming)
            events = c.projection["execution_events"]
            assert len(events) == 101
            assert events[:-1] == history
            assert events[-1]["stream_seq"] == events[-1]["stream_seq_end"] == 106
            assert result == {"cursor": 106, "terminal": True}
            assert c.projection["content"] == "keep me"
    asyncio.run(run())


def test_historical_artifact_binding_requires_device_and_owned_conversation():
    from unittest.mock import AsyncMock

    async def run():
        row = dict(kernel_session_id="old", current=False, conversation_id="c", device_id="d",
                   execution_location="desktop", preset_id="code", profile_version="v", secret="hidden")
        c = Conversations()
        c.owned = AsyncMock()
        b = Bindings(row)
        b.by_kernel_session = AsyncMock(return_value=row)
        service = DesktopCodeBindingService(c, b, Profiles(), kernel_version="v")
        scope = dict(tenant_id="t", user_id="u", kernel_session_id="old")
        result = await service.artifact_binding(device_id="d", **scope)
        assert result["kernel_session_id"] == "old" and "secret" not in result
        b.by_kernel_session.assert_awaited_once_with("old", tenant_id="t", user_id="u")
        c.owned.assert_awaited_once_with("c", tenant_id="t", user_id="u")
        with pytest.raises(ValueError):
            await service.artifact_binding(device_id="other", **scope)
        c.owned.side_effect = LookupError()
        with pytest.raises(LookupError):
            await service.artifact_binding(device_id="d", **scope)
    asyncio.run(run())


def test_desktop_projects_authorized_citations_before_terminal(monkeypatch):
    from unittest.mock import AsyncMock
    monkeypatch.setattr("app.dsh_runtime.desktop_terminal.finish_memory", AsyncMock())
    async def run():
        turn = {"message_id": "desktop-msg-a", "status": "running", "evidence_bundles": [
            {"bundle": {"results": [{"tool": "knowledge_search", "content": "Source passage", "meta": {
                "document_id": "doc", "chunk_id": "chunk", "citation_id": "e:abc",
                "retrieval_channels": ["original"], "provenance": "unified_knowledge_retrieval",
            }}]}}
        ]}
        binding = {"binding_id": "b", "conversation_id": "c", "execution_location": "desktop",
                   "device_id": "device-a", "active_turn": turn}
        conversations = Conversations()
        conversations.messages["desktop-msg-a"] = {"execution_events": []}
        service = DesktopCodeBindingService(conversations, Bindings(binding), Profiles(), kernel_version="v")
        events = [
            {"event_id": "a", "type": "item.completed", "item_kind": "final_answer",
             "stream_seq": 1, "payload": {"text": "[source](#knowledge-source=e%3Aabc)"}},
            {"event_id": "b", "type": "run.completed", "stream_seq": 2},
        ]
        await service.project_events(tenant_id="tenant-a", user_id="user-a", device_id="device-a",
                                     kernel_session_id="session-a", message_id="desktop-msg-a", events=events)
        saved = conversations.projection
        evidence = saved["execution_events"][-2]
        assert evidence["item_kind"] == "evidence"
        assert saved["evidence_bundles"] == [evidence["payload"]]
        source = evidence["payload"]["sources"][0]
        assert (source["document_id"], source["chunk_id"], source["citation_id"]) == ("doc", "chunk", "e:abc")
    asyncio.run(run())
