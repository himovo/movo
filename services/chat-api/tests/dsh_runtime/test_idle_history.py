import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.dsh_runtime.context_usage import ContextUsageReader, capture_usage
from app.dsh_runtime.desktop_rotation import DesktopSuccessor, rotate_desktop
from app.dsh_runtime.profile.cold_history import staged_history
from app.dsh_runtime.profile.runtime_storage import RuntimeStorageLocator


def test_ten_reads_do_not_wake_a_runtime():
    data = {"available": True, "usedTokens": 23}
    row = {"binding_id": "a", "kernel_session_id": "k", "model_instance_id": "m", "context_usage": data}
    bindings = SimpleNamespace(current=AsyncMock(return_value=row), save_context_usage=AsyncMock())
    coordinator = SimpleNamespace(restore=AsyncMock())
    gateway = SimpleNamespace(context_usage=AsyncMock(return_value=data))
    reader = ContextUsageReader(bindings=bindings, coordinator=coordinator, gateway=gateway)

    async def run():
        for index in range(10):
            measured = await reader.read(str(index), tenant_id="t", user_id="u")
            assert measured["usedTokens"] == 23
        coordinator.restore.assert_not_called()
        gateway.context_usage.assert_not_called()
        await capture_usage(gateway, bindings, row, "msg")
        bindings.save_context_usage.assert_awaited_once_with("a", "msg", data)

    asyncio.run(run())


def test_failed_rotation_cleans_up_only_staging(tmp_path):
    storage = RuntimeStorageLocator(tmp_path)
    journal = storage.successor("source") / "_no-cwd/dsh-old/session.v4.jsonl"
    journal.parent.mkdir(parents=True)
    journal.write_text("example")

    async def run():
        with pytest.raises(RuntimeError):
            async with staged_history(storage, "source", "dsh-old") as reference:
                staging = tmp_path / reference.removeprefix("journal:")
                assert (staging / "_no-cwd/dsh-old/session.v4.jsonl").read_text() == "example"
                raise RuntimeError("cancel")
        assert not staging.exists()
        assert journal.read_text() == "example"
        with pytest.raises(ValueError):
            storage.predecessor("source", "../dsh-old")

    asyncio.run(run())


@pytest.mark.parametrize("native", [False, True])
def test_desktop_handoff_requires_the_current_idle_binding_and_latest_profile(native):
    previous = dict(binding_id="old", preset_id="askai-desktop-native" if native else "code",
                    source_workspace_id=None if native else "original", worktree=not native)
    service = SimpleNamespace(resolve=AsyncMock(return_value=previous), replace=AsyncMock(return_value={"binding_id":"next"}))
    bootstrap = SimpleNamespace(prepare=AsyncMock(return_value=SimpleNamespace(profile_version="p", model_instance_id="m")))
    request = SimpleNamespace(device_id="device", runtime_id="runtime", profile_version="p",
                              successor=DesktopSuccessor(previous_binding_id="old", model_instance_id="m",
                                  kernel_session_id=("dsh-native-" if native else "dsh-code-") + "a"*36,
                                  workspace_id=None if native else "ws"))

    async def rotate():
        return await rotate_desktop(service, bootstrap, tenant_id="t", user_id="u",
                                    conversation_id="c", request=request, authorize=AsyncMock())

    previous["active_turn"] = {"status": "running"}
    with pytest.raises(ValueError, match="busy"):
        asyncio.run(rotate())
    previous["active_turn"] = None
    request.profile_version = "stale"
    with pytest.raises(ValueError, match="policy"):
        asyncio.run(rotate())
    service.replace.assert_not_called()
    request.profile_version = "p"
    assert asyncio.run(rotate())["binding_id"] == "next"
    args = service.replace.await_args.kwargs
    assert args["replaces_binding_id"] == "old" and args["conversation_id"] == "c"
    assert args["source_workspace_id"] == previous["source_workspace_id"]


def test_implicit_unavailable_model_uses_authorized_default_and_explicit_choice_never_switches():
    from app.dsh_runtime.profile.catalog import UnavailableModel
    from app.dsh_runtime.profile.synchronizer import ConversationProfileSynchronizer
    from tests.dsh_runtime.test_conversation_profile_sync import _binding, _profile, _Profiles, _Coordinator

    class Profiles(_Profiles):
        async def compile_model_profile(self, **kwargs):
            if kwargs["model_instance_id"] == "model-a":
                raise UnavailableModel("model instance is disabled")
            assert kwargs["model_instance_id"] is None
            return self.desired

    coordinator = _Coordinator()
    coordinator.restore = AsyncMock(side_effect=AssertionError("old profile must stay cold"))
    sync = ConversationProfileSynchronizer(Profiles(_profile("rp-new", model="model-b")), coordinator)
    scope = dict(tenant_id="tenant-a", user_id="user-a")
    result = asyncio.run(sync.synchronize(_binding(), **scope))
    assert result.binding["model_instance_id"] == "model-b"
    with pytest.raises(UnavailableModel):
        asyncio.run(sync.synchronize(_binding(), **scope, model_instance_id="model-a"))
    assert coordinator.rotations == [("rp-new", "model-b")]


def test_history_fallback_is_bounded_and_never_replays_tool_results_or_grants():
    from app.dsh_runtime.profile.continuation import continuation_text

    conversations = SimpleNamespace(recent_reference=AsyncMock(return_value=[
        {"role": "user", "content": "current"},
        {"role": "assistant", "content": "previous", "approval": "forbidden"},
        {"role": "tool", "content": "forbidden"},
        {"role": "user", "content": "x" * 90000},
    ]))
    binding = {"tenant_id": "tenant", "conversation_id": "conversation", "needs_history_reference": True}
    prompt = asyncio.run(continuation_text(conversations, binding, "message", "current"))
    assert len(prompt) < 25000 and "previous" in prompt and "forbidden" not in prompt
    assert prompt.endswith("current") and '"text": "current"' not in prompt
    assert asyncio.run(continuation_text(conversations, {}, "message", "raw")) == "raw"
    assert conversations.recent_reference.await_count == 1
