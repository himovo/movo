"""Bound the lifetime of a streaming read independently of conversation membership."""

from time import monotonic

from fastapi import HTTPException

from app.services.end_user_session import resolve_session_user


class StreamSession:
    def __init__(self, authorization: str | None, tenant_id: str, user_id: str):
        self._authorization = authorization
        self._tenant_id = tenant_id
        self._user_id = user_id
        # The request dependency already authenticated this connection.
        self._next_check = monotonic() + 1.0

    async def active(self) -> bool:
        now = monotonic()
        if now < self._next_check:
            return True
        try:
            resolved = await resolve_session_user(self._authorization, record_activity=False)
        except HTTPException as exc:
            if exc.status_code in (401, 403):
                return False
            raise
        if resolved["main_id"] != self._tenant_id or str(resolved["user"]["_id"]) != self._user_id:
            return False
        self._next_check = now + 1.0
        return True
