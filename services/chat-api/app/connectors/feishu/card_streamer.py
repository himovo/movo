from __future__ import annotations

import asyncio
import logging
import re
import time
from typing import Any

from ..locales import bot_text
from .api_client import FeishuApiError, FeishuRuntimeClient

logger = logging.getLogger(__name__)
_CITATION_LINK_RE = re.compile(r"\[(\d+)\]\(#knowledge-source=[^)]+\)")
_ELEMENT_ID = "answer_md"


def sanitize_feishu_markdown(text: str) -> str:
    cleaned = _CITATION_LINK_RE.sub(r"[\1]", text or "")
    return cleaned.strip()


def _classic_card(markdown_body: str, deep_link_url: str = "", link_label: str = "") -> dict[str, Any]:
    elements: list[dict[str, Any]] = [{"tag": "markdown", "content": markdown_body or "..."}]
    if deep_link_url and link_label:
        elements.append({"tag": "hr"})
        elements.append(
            {
                "tag": "action",
                "actions": [
                    {
                        "tag": "button",
                        "text": {"tag": "plain_text", "content": link_label},
                        "type": "default",
                        "url": deep_link_url,
                    }
                ],
            }
        )
    return {"config": {"wide_screen_mode": True, "update_multi": True}, "elements": elements}


class FeishuCardStreamer:
    """Streams incremental assistant output to Feishu via CardKit v1 with classic IM card fallback."""

    def __init__(
        self,
        *,
        client: FeishuRuntimeClient,
        chat_id: str,
        reply_to_message_id: str = "",
        reply_in_thread: bool = False,
        streaming_enabled: bool = True,
        lang: str = "zh",
        throttle_seconds: float = 0.35,
    ) -> None:
        self.client = client
        self.chat_id = chat_id
        self.reply_to_message_id = reply_to_message_id
        self.reply_in_thread = reply_in_thread
        self.streaming_enabled = streaming_enabled
        self.lang = lang
        self.throttle_seconds = throttle_seconds
        self._card_id = ""
        self._message_id = ""
        self._sequence = 0
        self._use_cardkit = False
        self._last_pushed = ""
        self._last_push_ts = 0.0
        self._pending_text = ""
        self._flush_task: asyncio.Task[None] | None = None
        self._has_answer = False

    @property
    def has_answer(self) -> bool:
        return self._has_answer

    def _next_seq(self) -> int:
        self._sequence += 1
        return self._sequence

    async def start(self, initial_text: str = "") -> None:
        placeholder = initial_text or bot_text("thinking", self.lang)
        if not self.streaming_enabled:
            return
        card_schema = {
            "schema": "2.0",
            "config": {
                "update_multi": True,
                "streaming_mode": True,
                "streaming_config": {
                    "print_frequency_ms": {"default": 20},
                    "print_step": {"default": 12},
                    "print_strategy": "fast",
                },
                "summary": {"content": placeholder[:80]},
            },
            "body": {
                "elements": [
                    {
                        "tag": "markdown",
                        "content": placeholder,
                        "element_id": _ELEMENT_ID,
                    }
                ]
            },
        }
        try:
            self._card_id = await self.client.create_streaming_card(card_schema)
            if self._card_id:
                self._message_id = await self.client.send_card_message(
                    chat_id=self.chat_id,
                    reply_to_message_id=self.reply_to_message_id,
                    reply_in_thread=self.reply_in_thread,
                    card_content={"type": "card", "data": {"card_id": self._card_id}},
                )
                self._use_cardkit = True
                self._last_pushed = placeholder
                self._last_push_ts = time.monotonic()
                return
        except FeishuApiError as exc:
            logger.info("CardKit unavailable (code=%s), falling back to classic interactive card", exc.code)
        except Exception as exc:
            logger.info("CardKit initialization failed (%s), falling back to classic interactive card", exc)

        self._message_id = await self.client.send_card_message(
            chat_id=self.chat_id,
            reply_to_message_id=self.reply_to_message_id,
            reply_in_thread=self.reply_in_thread,
            card_content=_classic_card(placeholder),
        )
        self._last_pushed = placeholder
        self._last_push_ts = time.monotonic()

    async def _push_text(self, text: str) -> None:
        if not text or text == self._last_pushed:
            return
        try:
            if self._use_cardkit and self._card_id:
                await self.client.stream_card_element(self._card_id, _ELEMENT_ID, text, self._next_seq())
            elif self._message_id:
                await self.client.patch_interactive_message(self._message_id, _classic_card(text))
            self._last_pushed = text
            self._last_push_ts = time.monotonic()
        except Exception as exc:
            logger.debug("Transient Feishu card stream update error: %s", exc)

    async def _flush_loop(self) -> None:
        try:
            while self._pending_text and self._pending_text != self._last_pushed:
                wait_for = self.throttle_seconds - (time.monotonic() - self._last_push_ts)
                if wait_for > 0:
                    await asyncio.sleep(wait_for)
                target = self._pending_text
                if not target or target == self._last_pushed:
                    break
                await self._push_text(target)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.debug("Feishu card background flush exited: %s", exc)

    async def set_status(self, status_text: str) -> None:
        if self._has_answer or not self.streaming_enabled:
            return
        cleaned = sanitize_feishu_markdown(status_text)
        if not cleaned or cleaned == self._last_pushed:
            return
        if (time.monotonic() - self._last_push_ts) < 0.8:
            return
        await self._push_text(cleaned)

    async def update(self, markdown_text: str, *, force: bool = False) -> None:
        if not self.streaming_enabled:
            return
        sanitized = sanitize_feishu_markdown(markdown_text)
        if not sanitized or sanitized == self._last_pushed:
            return
        self._has_answer = True
        self._pending_text = sanitized
        if force or self.throttle_seconds <= 0:
            if self._flush_task and not self._flush_task.done():
                self._flush_task.cancel()
                try:
                    await self._flush_task
                except asyncio.CancelledError:
                    pass
            await self._push_text(sanitized)
            return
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
        body = sanitize_feishu_markdown(final_markdown) or bot_text("empty_answer", self.lang)
        link_label = bot_text("open_in_movo", self.lang) if deep_link_url else ""

        if not self.streaming_enabled or (not self._card_id and not self._message_id):
            await self.client.send_card_message(
                chat_id=self.chat_id,
                reply_to_message_id=self.reply_to_message_id,
                reply_in_thread=self.reply_in_thread,
                card_content=_classic_card(body, deep_link_url, link_label),
            )
            return

        if self._use_cardkit and self._card_id:
            try:
                if body != self._last_pushed:
                    await self.client.stream_card_element(
                        self._card_id, _ELEMENT_ID, body, self._next_seq()
                    )
            except Exception as exc:
                logger.warning("Final CardKit content update failed: %s", exc)
            summary_line = re.sub(r"\s+", " ", body)[:80]
            try:
                await self.client.update_card_settings(
                    self._card_id,
                    {"config": {"streaming_mode": False}, "summary": {"content": summary_line}},
                    self._next_seq(),
                )
            except Exception as exc:
                logger.debug("Closing CardKit streaming mode failed: %s", exc)
            if deep_link_url and link_label:
                try:
                    await self.client.append_card_elements(
                        self._card_id,
                        [
                            {"tag": "hr"},
                            {"tag": "markdown", "content": f"[{link_label}]({deep_link_url})"},
                        ],
                        self._next_seq(),
                    )
                except Exception as exc:
                    logger.warning("Appending CardKit footer link failed: %s", exc)
            return

        if self._message_id:
            try:
                await self.client.patch_interactive_message(
                    self._message_id,
                    _classic_card(body, deep_link_url, link_label),
                )
            except Exception as exc:
                logger.warning("Final classic card patch failed: %s", exc)
