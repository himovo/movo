"""Desktop task ownership across message, binding and conversation writes."""
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.dsh_runtime.bindings import KernelBindingRepository
from app.dsh_runtime.chat_service import DshChatService
from app.dsh_runtime.conversation import ConversationRepository
from app.dsh_runtime.desktop_binding import DesktopCodeBindingService
from app.dsh_runtime.turn_cancellation import TurnCancellationCoordinator


@pytest.mark.parametrize("preset", ["code", "askai-desktop-native"])
def test_repair_and_replay_are_scoped_to_the_original_turn(real_mongo_db, monkeypatch, preset):
    db = real_mongo_db.db
    c = ConversationRepository(db)
    b = KernelBindingRepository(db)
    service = DesktopCodeBindingService(c, b, None, kernel_version="test")
    monkeypatch.setattr("app.dsh_runtime.desktop_binding.prepare_memory", AsyncMock())
    monkeypatch.setattr("app.dsh_runtime.desktop_terminal.finish_memory", AsyncMock())
    auth = dict(tenant_id="t", user_id="u")
    owner = dict(**auth, device_id="d", kernel_session_id="s")
    chat = SimpleNamespace(_conversations=c, _bindings=b)

    async def run():
        session = await c.create(**auth, title="test")
        oid = session["_id"]
        await db.agent_kernel_bindings.insert_one(dict(
            **owner, binding_id="b", current=True, conversation_id=str(oid),
            preset_id=preset, execution_location="desktop", active_turn=None,
        ))
        first, second = "desktop-msg-first", "desktop-msg-next"
        await service.start_turn(**owner, message_id=first, text="first", after_cursor=40)
        if preset == "code":
            await db.chat_messages.update_one({"message_id": first}, {"$set": {"desktop_revision": 0}})
            assert (await c.message(first, **auth))["desktop_revision"] == 0
        with pytest.raises(ValueError, match="already running"):
            await service.start_turn(**owner, message_id=second, text="second")
        start = dict(type="run.started", stream_seq=41, ts=1, v=3, event_id="start")
        end = dict(type="run.completed", stream_seq=42, ts=2, v=3, event_id="end")
        await service.project_events(**owner, message_id=first, events=[start])
        active = await DshChatService.snapshot(chat, first, **auth, after_cursor=40)
        assert active["live"] and active["events"] == [start]
        with monkeypatch.context() as patch:
            patch.setattr(b, "finish_turn", AsyncMock(side_effect=TimeoutError))
            with pytest.raises(TimeoutError):
                await service.project_events(**owner, message_id=first, events=[end])
        snap = await DshChatService.snapshot(chat, first, **auth, after_cursor=41)
        assert not snap["live"] and snap["events"] == [end]
        assert "active_run" not in await db.chat_sessions.find_one({"_id": oid})
        assert (await b.by_message(first, tenant_id="t"))["active_turn"]["status"] == "completed"
        with pytest.raises(ValueError, match="desktop_projection_changed"):
            await c.update_assistant_projection(**auth, message_id=first, content="", execution_events=[],
                                                desktop_revision=1)
        await service.start_turn(**owner, message_id=second, text="second", after_cursor=42)
        with pytest.raises(ValueError, match="turn_changed"):
            await service.cancel_turn(**owner, reason="stop", expected_message_id=first)
        assert (await DshChatService.snapshot(chat, first, **auth, after_cursor=42))["status"] == "completed"
        assert (await db.chat_sessions.find_one({"_id": oid}))["active_run"]["message_id"] == second
        with monkeypatch.context() as patch:
            patch.setattr(c, "clear_active_run", AsyncMock(side_effect=TimeoutError))
            with pytest.raises(TimeoutError):
                await service.cancel_turn(**owner, reason="stop", expected_message_id=second)
        await service.cancel_turn(**owner, reason="stop", expected_message_id=second)
        assert "active_run" not in await db.chat_sessions.find_one({"_id": oid})
        row = await c.message(second, **auth)
        assert [e["type"] for e in row["execution_events"]] == ["run.cancelled"]

        # Simulate an older client recovering a reset journal. A browser can
        # reconcile an interrupted terminal write without contacting DSH.
        third = "desktop-msg-recovered"
        await service.start_turn(**owner, message_id=third, text="recover", after_cursor=-1)
        history = [dict(type="item.completed", stream_seq=n, ts=n, event_id=str(n), v=3) for n in range(1, 101)]
        await service.project_events(**owner, message_id=third, events=history)
        failure = dict(type="run.failed", stream_seq=1, stream_seq_end=1, ts=200, event_id="failed", v=3)
        with monkeypatch.context() as patch:
            patch.setattr(b, "finish_turn", AsyncMock(side_effect=TimeoutError))
            with pytest.raises(TimeoutError):
                await service.project_events(**owner, message_id=third, events=[failure])
        chat._runtime_coordinator = AsyncMock()
        assert await TurnCancellationCoordinator.cancel(chat, str(oid), **auth, expected_message_id=third)
        chat._runtime_coordinator.restore.assert_not_awaited()
        row = await c.message(third, **auth)
        assert row["execution_events"][:-1] == history
        snap = await DshChatService.snapshot(chat, third, **auth, after_cursor=100)
        assert not snap["live"] and snap["status"] == "failed"
        assert snap["events"] == [{**failure, "stream_seq": 101, "stream_seq_end": 101}]
        assert "active_run" not in await db.chat_sessions.find_one({"_id": oid})

    real_mongo_db.run(run())
