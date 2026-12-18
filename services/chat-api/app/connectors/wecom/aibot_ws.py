from __future__ import annotations

import asyncio
import json
import logging
import random
import uuid
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

import websockets

from ..store import update_bot_runtime_status
from .streamer import WsStreamResponder

logger = logging.getLogger(__name__)

WECOM_AIBOT_WS_URL = "wss://openws.work.weixin.qq.com"
AiBotEventCallback = Callable[[str, dict[str, Any], WsStreamResponder], Awaitable[None]]


class WeComAiBotWsWorker:
    """Maintains a persistent WeCom Intelligent Bot WebSocket long connection."""

    def __init__(
        self,
        *,
        connector_id: str,
        bot_id: str,
        secret: str,
        on_event: AiBotEventCallback,
        ws_url: str = WECOM_AIBOT_WS_URL,
    ) -> None:
        self.connector_id = connector_id
        self.bot_id = bot_id.strip()
        self.secret = secret.strip()
        self.on_event = on_event
        self.ws_url = ws_url
        self._heartbeat_interval = 30.0
        self._reconnect_interval = 8.0
        self._send_lock = asyncio.Lock()
        self._bg_tasks: set[asyncio.Task[None]] = set()

    def _spawn(self, req_id: str, body: dict[str, Any], responder: WsStreamResponder) -> None:
        task = asyncio.create_task(self._safe_handle(req_id, body, responder))
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)

    async def _safe_handle(self, req_id: str, body: dict[str, Any], responder: WsStreamResponder) -> None:
        try:
            await self.on_event(req_id, body, responder)
        except Exception as exc:
            logger.warning("WeCom AI Bot handler failed: connector=%s error=%s", self.connector_id, exc)

    async def run_forever(self) -> None:
        attempt = 0
        try:
            while True:
                try:
                    await update_bot_runtime_status(self.connector_id, state="connecting", last_error="")
                    await self._consume_socket()
                    attempt = 0
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    attempt += 1
                    err_text = str(exc)[:300]
                    logger.warning(
                        "WeCom AI Bot WebSocket disconnected: connector=%s attempt=%s error=%s",
                        self.connector_id,
                        attempt,
                        err_text,
                    )
                    await update_bot_runtime_status(
                        self.connector_id,
                        state="error",
                        last_error=err_text,
                    )
                    delay = min(60.0, max(3.0, self._reconnect_interval * min(attempt, 5))) + random.uniform(0.2, 2.0)
                    await asyncio.sleep(delay)
        finally:
            for task in list(self._bg_tasks):
                task.cancel()
            try:
                await update_bot_runtime_status(self.connector_id, state="stopped")
            except Exception:
                pass

    async def _send_json(self, ws: Any, frame: dict[str, Any]) -> None:
        async with self._send_lock:
            await ws.send(json.dumps(frame, ensure_ascii=False))

    async def _consume_socket(self) -> None:
        async with websockets.connect(self.ws_url, ping_interval=None, max_size=8 * 1024 * 1024) as ws:
            sub_req_id = f"aibot_subscribe_{uuid.uuid4().hex[:16]}"
            await self._send_json(
                ws,
                {
                    "cmd": "aibot_subscribe",
                    "headers": {"req_id": sub_req_id},
                    "body": {"bot_id": self.bot_id, "secret": self.secret},
                },
            )
            raw_ack = await asyncio.wait_for(ws.recv(), timeout=12.0)
            ack_text = raw_ack.decode("utf-8", errors="replace") if isinstance(raw_ack, bytes) else str(raw_ack)
            ack = json.loads(ack_text)
            errcode = int(ack.get("errcode", -1))
            if errcode != 0:
                raise RuntimeError(f"WeCom aibot_subscribe rejected ({errcode}): {ack.get('errmsg', '')}")

            now = datetime.utcnow()
            await update_bot_runtime_status(
                self.connector_id,
                state="connected",
                connected_at=now,
                last_heartbeat_at=now,
                last_error="",
                bot_name=self.bot_id,
            )

            ping_task = asyncio.create_task(self._heartbeat_loop(ws))
            try:
                async for raw in ws:
                    text = raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else str(raw)
                    await self._handle_frame(ws, text)
            finally:
                ping_task.cancel()
                try:
                    await ping_task
                except asyncio.CancelledError:
                    pass

    async def _heartbeat_loop(self, ws: Any) -> None:
        while True:
            await asyncio.sleep(self._heartbeat_interval)
            await self._send_json(
                ws,
                {
                    "cmd": "ping",
                    "headers": {"req_id": f"ping_{uuid.uuid4().hex[:12]}"},
                },
            )
            await update_bot_runtime_status(self.connector_id, last_heartbeat_at=datetime.utcnow())

    async def _handle_frame(self, ws: Any, raw_text: str) -> None:
        try:
            frame = json.loads(raw_text)
        except Exception:
            return
        if not isinstance(frame, dict):
            return

        cmd = str(frame.get("cmd") or "").strip()
        headers = frame.get("headers") if isinstance(frame.get("headers"), dict) else {}
        req_id = str(headers.get("req_id") or "").strip()
        body = frame.get("body") if isinstance(frame.get("body"), dict) else {}

        if cmd == "aibot_msg_callback" and req_id and body:
            await update_bot_runtime_status(self.connector_id, last_event_at=datetime.utcnow())

            async def responder(reply_body: dict[str, Any]) -> None:
                await self._send_json(
                    ws,
                    {
                        "cmd": "aibot_respond_msg",
                        "headers": {"req_id": req_id},
                        "body": reply_body,
                    },
                )

            self._spawn(req_id, body, responder)
