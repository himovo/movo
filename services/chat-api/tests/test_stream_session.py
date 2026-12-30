import asyncio
from unittest.mock import AsyncMock

from fastapi import HTTPException

from app.services import stream_session


def test_disabled_session_stops_stream_without_activity_writes(monkeypatch):
    clock = [0]
    monkeypatch.setattr(stream_session, "monotonic", lambda: clock[0])
    resolve = AsyncMock(side_effect=[{"main_id": "a", "user": {"_id": "u"}}, HTTPException(401)])
    monkeypatch.setattr(stream_session, "resolve_session_user", resolve)
    session = stream_session.StreamSession("Bearer test", "a", "u")
    for tick, expected in [(0, True), (1, True), (1.1, True), (2, False)]:
        clock[0] = tick
        assert asyncio.run(session.active()) is expected
    assert resolve.await_count == 2
    resolve.assert_called_with("Bearer test", record_activity=False)
