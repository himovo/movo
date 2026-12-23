import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

from bson import ObjectId

from app.services.token_usage_chat_history import load_visible_turn


def test_request_does_not_pair_across_questions():
    oid = ObjectId()
    first = {"role": "user", "seq": 1, "content": "first"}
    second = {"role": "user", "seq": 4, "content": "second"}
    messages = SimpleNamespace(
        count_documents=AsyncMock(side_effect=[2, 1]),
        find_one=AsyncMock(side_effect=[None, first, second]),
    )
    db = SimpleNamespace(chat_sessions=SimpleNamespace(find_one=AsyncMock(return_value={"title": "A"})),
                         chat_messages=messages)
    result = asyncio.run(load_visible_turn(
        db, {"session_id": str(oid), "user_request_id": "first"}, "tenant", allow_estimate=False,
    ))
    messages.count_documents.assert_not_called()
    assert result["match"] == "exact"
    assert [msg["content"] for msg in result["messages"]] == ["first"]
    for call in messages.find_one.await_args_list:
        assert call.args[0]["main_id"] == "tenant"
        assert call.args[0]["session_id"] == oid
        assert call.args[0]["message_type"] == {"$ne": "context_summary"}


def test_non_prefixed_binding_uses_start_time_before_later_turn():
    oid = ObjectId()
    started = datetime(2026, 1, 1, tzinfo=timezone.utc)
    messages = SimpleNamespace(
        count_documents=AsyncMock(side_effect=[3, 0]),
        find_one=AsyncMock(side_effect=[{"role": "user", "seq": 1}, {"role": "assistant", "seq": 5}]),
    )
    db = SimpleNamespace(
        agent_kernel_bindings=SimpleNamespace(find_one=AsyncMock(return_value={"conversation_id": str(oid)})),
        chat_sessions=SimpleNamespace(find_one=AsyncMock(return_value={"title": "A"})),
        chat_messages=messages,
    )
    result = asyncio.run(load_visible_turn(db, {
        "session_id": "opaque", "created_at": datetime(2026, 1, 2), "start_time": int(started.timestamp() * 1000),
    }, "tenant"))
    assert result["match"] == "time"
    assert messages.find_one.await_args_list[0].args[0]["created_at"] == {"$lte": started}
    assert len(result["messages"]) == 2


def test_unavailable_session_never_returns_content():
    db = SimpleNamespace(chat_sessions=SimpleNamespace(find_one=AsyncMock(return_value=None)),
                         chat_messages=AsyncMock())
    result = asyncio.run(load_visible_turn(db, {"session_id": str(ObjectId())}, "tenant"))
    assert result["match"] == "unavailable" and result["messages"] == []
    db.chat_messages.find_one.assert_not_called()


def test_audit_never_guesses_from_session_or_time():
    db = SimpleNamespace(chat_messages=AsyncMock())
    data = asyncio.run(load_visible_turn(db, {"session_id": str(ObjectId()), "start_time": 1234},
                                         "tenant", allow_estimate=False))
    assert data["match"] == "unlinked" and not data["messages"]
    db.chat_messages.find_one.assert_not_called()
