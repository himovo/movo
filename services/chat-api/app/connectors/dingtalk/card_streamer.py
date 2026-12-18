from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from typing import Any

from ..locales import bot_text
from .api_client import DingTalkRuntimeClient

logger = logging.getLogger(__name__)
_CITATION_LINK_RE = re.compile(r"\[(\d+)\]\(#knowledge-source=[^)]+\)")


def sanitize_dingtalk_markdown(text: str) -> str:
    return _CITATION_LINK_RE.sub(r"[\1]", text or "").strip()


class DingTalkCardStreamer:
    """Streams assistant replies to DingTalk via AI Card with automatic Markdown fallback."""

    def __init__(
        self,
        *,
        client: DingTalkRuntimeClient,
        conversation_type: str,
        open_conversation_id: str,
        staff_id: str,
        session_webhook: str = "",
        streaming_enabled: bool = True,
        lang: str = "zh",
        throttle_seconds: float = 0.35,
    ) -> None:
        self.client = client
        self.conversation_type = conversation_type
        self.open_conversation_id = open_conversation_id
        self.staff_id = staff_id
        self.session_webhook = session_webhook
        self.streaming_enabled = streaming_enabled
        self.lang = lang
        self.throttle_seconds = throttle_seconds
        self._out_track_id = ""
        self._use_ai_card = False
        self._last_pushed = ""
        self._last_push_ts = 0.0
        self._pending_text = ""
        self._flush_task: asyncio.Task[None] | None = None
        self._has_answer = False

    @property
    def has_answer(self) -> bool:
        return self._has_answer

    async def start(self, initial_text: str = "") -> None:
        if not self.streaming_enabled or not self.client.card_template_id:
            return
        if self.conversation_type != "2" and not self.staff_id:
            return
        placeholder = initial_text or bot_text("thinking", self.lang)
        track_id = f"movo_dt_{uuid.uuid4().hex}"
        try:
            await self.client.create_and_deliver_card(
                out_track_id=track_id,
                conversation_type=self.conversation_type,
                open_conversation_id=self.open_conversation_id,
                staff_id=self.staff_id,
                content=placeholder,
            )
            self._out_track_id = track_id
            self._use_ai_card = True
            self._last_pushed = placeholder
            self._last_push_ts = time.monotonic()
        except Exception as exc:
            logger.info("DingTalk AI Card unavailable (%s), falling back to standard Markdown reply", exc)
            self._use_ai_card = False

    async def _push_text(self, text: str, *, finalize: bool = False) -> None:
        if not self._use_ai_card or not self._out_track_id:
            return
        if not finalize and (not text or text == self._last_pushed):
            return
        try:
            await self.client.stream_card_content(
                out_track_id=self._out_track_id,
                content=text,
                is_finalize=finalize,
            )
            self._last_pushed = text
            self._last_push_ts = time.monotonic()
        except Exception as exc:
            logger.debug("DingTalk AI Card streaming update error: %s", exc)

    async def _flush_loop(self) -> None:
        try:
            while self._pending_text and self._pending_text != self._last_pushed:
                wait_for = self.throttle_seconds - (time.monotonic() - self._last_push_ts)
                if wait_for > 0:
                    await asyncio.sleep(wait_for)
                target = self._pending_text
                if not target or target == self._last_pushed:
                    break
                await self._push_text(target, finalize=False)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.debug("DingTalk background flush exited: %s", exc)

    async def set_status(self, status_text: str) -> None:
        if self._has_answer or not self._use_ai_card:
            return
        cleaned = sanitize_dingtalk_markdown(status_text)
        if not cleaned or cleaned == self._last_pushed:
            return
        if (time.monotonic() - self._last_push_ts) < 0.8:
            return
        await self._push_text(cleaned, finalize=False)

    async def update(self, markdown_text: str) -> None:
        if not self._use_ai_card:
            return
        sanitized = sanitize_dingtalk_markdown(markdown_text)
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

        body = sanitize_dingtalk_markdown(final_markdown) or bot_text("empty_answer", self.lang)
        if deep_link_url:
            link_label = bot_text("open_in_movo", self.lang)
            body = f"{body}\n\n---\n[{link_label}]({deep_link_url})"

        if self._use_ai_card and self._out_track_id:
            await self._push_text(body, finalize=True)
            return

        summary_title = re.sub(r"\s+", " ", body)[:48] or "MOVO"
        if self.session_webhook:
            try:
                await self.client.reply_via_session_webhook(self.session_webhook, summary_title, body)
                return
            except Exception as exc:
                logger.warning("DingTalk sessionWebhook reply failed, trying OpenAPI fallback: %s", exc)

        if self.conversation_type == "2" and self.open_conversation_id:
            await self.client.send_robot_markdown(
                conversation_type="2",
                open_conversation_id=self.open_conversation_id,
                staff_id=self.staff_id,
                title=summary_title,
                markdown_text=body,
            )
        elif self.staff_id:
            await self.client.send_robot_markdown(
                conversation_type="1",
                open_conversation_id=self.open_conversation_id,
                staff_id=self.staff_id,
                title=summary_title,
                markdown_text=body,
            )
