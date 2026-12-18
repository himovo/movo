from __future__ import annotations

import asyncio
import json
import logging
import random
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

import websockets

from ..store import update_bot_runtime_status
from .api_client import DingTalkRuntimeClient

logger = logging.getLogger(__name__)
EventCallback = Callable[[dict[str, Any]], Awaitable[None]]

BOT_CALLBACK_TOPIC = "/v1.0/im/bot/messages/get"


class DingTalkStreamWorker:
    """Maintains a persistent DingTalk Stream WebSocket connection for one connector instance."""

    def __init__(
        self,
        *,
        connector_id: str,
        client: DingTalkRuntimeClient,
        on_event: EventCallback,
    ) -> None:
        self.connector_id = connector_id
        self.client = client
        self.on_event = on_event
        self._reconnect_interval = 10.0
        self._bg_tasks: set[asyncio.Task[None]] = set()

    def _spawn(self, payload: dict[str, Any]) -> None:
        task = asyncio.create_task(self._safe_handle(payload))
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)

    async def _safe_handle(self, payload: dict[str, Any]) -> None:
        try:
            await self.on_event(payload)
        except Exception as exc:
            logger.warning("DingTalk event handler failed: connector=%s error=%s", self.connector_id, exc)

    async def run_forever(self) -> None:
        attempt = 0
        try:
            while True:
                try:
                    await update_bot_runtime_status(self.connector_id, state="connecting", last_error="")
                    ws_url = await self.client.negotiate_stream_endpoint()
                    attempt = 0
                    await self._consume_socket(ws_url)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    attempt += 1
                    err_text = str(exc)[:300]
                    logger.warning(
                        "DingTalk Stream disconnected: connector=%s attempt=%s error=%s",
                        self.connector_id,
                        attempt,
                        err_text,
                    )
                    await update_bot_runtime_status(
                        self.connector_id,
                        state="error",
                        last_error=err_text,
                    )
                    delay = min(60.0, max(3.0, self._reconnect_interval * min(attempt, 4))) + random.uniform(0.2, 2.0)
                    await asyncio.sleep(delay)
        finally:
            for task in list(self._bg_tasks):
                task.cancel()
            try:
                await update_bot_runtime_status(self.connector_id, state="stopped")
            except Exception:
                pass

    async def _consume_socket(self, ws_url: str) -> None:
        async with websockets.connect(ws_url, ping_interval=30.0, ping_timeout=20.0, max_size=8 * 1024 * 1024) as ws:
            now = datetime.utcnow()
            await update_bot_runtime_status(
                self.connector_id,
                state="connected",
                connected_at=now,
                last_heartbeat_at=now,
                last_error="",
                bot_name=self.client.robot_code,
            )
            async for raw in ws:
                text = raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else str(raw)
                should_continue = await self._handle_frame(ws, text)
                if not should_continue:
                    return

    async def _handle_frame(self, ws: Any, raw_text: str) -> bool:
        try:
            frame = json.loads(raw_text)
        except Exception:
            return True
        if not isinstance(frame, dict):
            return True

        frame_type = str(frame.get("type") or "").upper()
        headers = frame.get("headers") if isinstance(frame.get("headers"), dict) else {}
        topic = str(headers.get("topic") or "")
        message_id = str(headers.get("messageId") or "")
        data_raw = str(frame.get("data") or "")

        if frame_type == "SYSTEM":
            if topic == "ping":
                ack = {
                    "code": 200,
                    "headers": headers,
                    "message": "OK",
                    "data": data_raw,
                }
                await ws.send(json.dumps(ack))
                await update_bot_runtime_status(self.connector_id, last_heartbeat_at=datetime.utcnow())
                return True
            if topic == "disconnect":
                return False
            return True

        ack_headers = {"contentType": "application/json", "messageId": message_id}
        if frame_type == "CALLBACK":
            await ws.send(
                json.dumps(
                    {
                        "code": 200,
                        "headers": ack_headers,
                        "message": "OK",
                        "data": json.dumps({"response": None}),
                    }
                )
            )
            if topic == BOT_CALLBACK_TOPIC and data_raw:
                try:
                    event_payload = json.loads(data_raw)
                except Exception:
                    event_payload = None
                if isinstance(event_payload, dict):
                    await update_bot_runtime_status(self.connector_id, last_event_at=datetime.utcnow())
                    self._spawn(event_payload)
            return True

        if frame_type == "EVENT":
            await ws.send(
                json.dumps(
                    {
                        "code": 200,
                        "headers": ack_headers,
                        "message": "OK",
                        "data": json.dumps({"status": "SUCCESS", "message": "OK"}),
                    }
                )
            )
        return True
