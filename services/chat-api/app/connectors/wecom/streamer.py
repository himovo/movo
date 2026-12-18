from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from ..locales import bot_text
from .api_client import WeComRuntimeClient

logger = logging.getLogger(__name__)
_CITATION_LINK_RE = re.compile(r"\[(\d+)\]\(#knowledge-source=[^)]+\)")
WsStreamResponder = Callable[[dict[str, Any]], Awaitable[None]]


def sanitize_wecom_markdown(text: str) -> str:
    return _CITATION_LINK_RE.sub(r"[\1]", text or "").strip()


def _truncate_utf8(text: str, max_bytes: int = 19800) -> str:
    raw = text.encode("utf-8")
    if len(raw) <= max_bytes:
        return text
    return raw[:max_bytes].decode("utf-8", errors="ignore") + "\n..."


class WeComStreamer:
    """Streams typewriter updates to WeCom Intelligent Bot WS or falls back to response_url / App IM."""

    def __init__(
        self,
        *,
        client: WeComRuntimeClient,
        ws_responder: WsStreamResponder | None = None,
        response_url: str = "",
        app_target_userid: str = "",
        streaming_enabled: bool = True,
        lang: str = "zh",
        throttle_seconds: float = 0.35,
    ) -> None:
        self.client = client
        self.ws_responder = ws_responder
        self.response_url = response_url.strip()
        self.app_target_userid = app_target_userid.strip()
        self.streaming_enabled = streaming_enabled
        self.lang = lang
        self.throttle_seconds = throttle_seconds
        self._stream_id = f"stream_{uuid.uuid4().hex[:16]}"
        self._last_pushed = ""
        self._last_push_ts = 0.0
        self._pending_text = ""
        self._flush_task: asyncio.Task[None] | None = None
        self._has_answer = False

    @property
    def has_answer(self) -> bool:
        return self._has_answer

    def _can_stream(self) -> bool:
        return bool(self.streaming_enabled and self.ws_responder is not None)

    async def start(self, initial_text: str = "") -> None:
        if not self._can_stream():
            return
        placeholder = initial_text or bot_text("thinking", self.lang)
        await self._push_ws_stream(placeholder, finish=False)

    async def _push_ws_stream(self, text: str, *, finish: bool) -> None:
        if self.ws_responder is None:
            return
        payload = {
            "msgtype": "stream",
            "stream": {
                "id": self._stream_id,
                "finish": finish,
                "content": _truncate_utf8(text),
            },
        }
        try:
            await self.ws_responder(payload)
            self._last_pushed = text
            self._last_push_ts = time.monotonic()
        except Exception as exc:
            logger.debug("WeCom WS stream chunk failed: %s", exc)

    async def _flush_loop(self) -> None:
        try:
            while self._pending_text and self._pending_text != self._last_pushed:
                wait_for = self.throttle_seconds - (time.monotonic() - self._last_push_ts)
                if wait_for > 0:
                    await asyncio.sleep(wait_for)
                target = self._pending_text
                if not target or target == self._last_pushed:
                    break
                await self._push_ws_stream(target, finish=False)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.debug("WeCom background flush exited: %s", exc)

    async def set_status(self, status_text: str) -> None:
        if self._has_answer or not self._can_stream():
            return
        cleaned = sanitize_wecom_markdown(status_text)
        if not cleaned or cleaned == self._last_pushed:
            return
        if (time.monotonic() - self._last_push_ts) < 0.8:
            return
        await self._push_ws_stream(cleaned, finish=False)

    async def update(self, markdown_text: str) -> None:
        if not self._can_stream():
            return
        sanitized = sanitize_wecom_markdown(markdown_text)
        if not sanitized or sanitized == self._last_pushed:
            return
        self._has_answer = True
        self._pending_text = sanitized
        if self._flush_task is None or self._flush_task.done():
            self._flush_task = asyncio.create_task(self._flush_loop())

    async def finish(self, final_markdown: str, *, deep_link_url: str = "") -> None:
        if self._flush_task and not self._flush_task.done():
            self._pending_text = ""
            self._flush_task.cancel()
            try:
                await self._flush_task
            except asyncio.CancelledError:
                pass

        body = sanitize_wecom_markdown(final_markdown) or bot_text("empty_answer", self.lang)
        if deep_link_url:
            link_label = bot_text("open_in_movo", self.lang)
            body = f"{body}\n\n[{link_label}]({deep_link_url})"

        if self.ws_responder is not None:
            await self._push_ws_stream(body, finish=True)
            return

        if self.response_url:
            try:
                await self.client.post_response_url(
                    self.response_url,
                    {"msgtype": "markdown", "markdown": {"content": _truncate_utf8(body)}},
                )
                return
            except Exception as exc:
                logger.warning("WeCom response_url delivery failed: %s", exc)

        if self.app_target_userid and self.client.corp_secret:
            await self.client.send_app_markdown(self.app_target_userid, body)
