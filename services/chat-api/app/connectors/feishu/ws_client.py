from __future__ import annotations

import asyncio
import gzip
import json
import logging
import random
import time
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any
from urllib.parse import parse_qs, urlparse

import websockets

from ..store import update_bot_runtime_status
from .api_client import FeishuRuntimeClient
from .pbbp2 import (
    FRAME_METHOD_CONTROL,
    FRAME_METHOD_DATA,
    HEADER_BIZ_RT,
    HEADER_MESSAGE_ID,
    HEADER_SEQ,
    HEADER_SUM,
    HEADER_TYPE,
    MSG_TYPE_CARD,
    MSG_TYPE_EVENT,
    MSG_TYPE_PONG,
    Pbbp2Frame,
    Pbbp2Header,
    build_ping_frame,
    decode_frame,
    encode_frame,
)

logger = logging.getLogger(__name__)
EventCallback = Callable[[dict[str, Any]], Awaitable[None]]


class _FragmentAssembler:
    """Reassembles multi-frame pbbp2 payloads split across SUM/SEQ headers."""

    def __init__(self, ttl_seconds: float = 30.0) -> None:
        self._ttl = ttl_seconds
        self._buckets: dict[str, tuple[float, int, dict[int, bytes]]] = {}

    def push(self, message_id: str, total: int, seq: int, chunk: bytes) -> bytes | None:
        if total <= 1 or not message_id:
            return chunk
        now = time.monotonic()
        expired = [k for k, (ts, _, _) in self._buckets.items() if now - ts > self._ttl]
        for k in expired:
            self._buckets.pop(k, None)

        entry = self._buckets.get(message_id)
        if entry is None or entry[1] != total:
            parts: dict[int, bytes] = {}
            self._buckets[message_id] = (now, total, parts)
        else:
            parts = entry[2]
        parts[seq] = chunk
        if len(parts) < total:
            return None
        self._buckets.pop(message_id, None)
        return b"".join(parts[idx] for idx in range(total) if idx in parts)


class FeishuLongConnectionWorker:
    """Maintains a persistent Feishu pbbp2 WebSocket connection for one connector instance."""

    def __init__(
        self,
        *,
        connector_id: str,
        client: FeishuRuntimeClient,
        on_event: EventCallback,
    ) -> None:
        self.connector_id = connector_id
        self.client = client
        self.on_event = on_event
        self._ping_interval = 90.0
        self._reconnect_interval = 15.0
        self._assembler = _FragmentAssembler()
        self._bg_tasks: set[asyncio.Task[None]] = set()

    def _spawn(self, payload: dict[str, Any]) -> None:
        task = asyncio.create_task(self._safe_handle(payload))
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)

    async def _safe_handle(self, payload: dict[str, Any]) -> None:
        try:
            await self.on_event(payload)
        except Exception as exc:
            logger.warning("Feishu event handler failed: connector=%s error=%s", self.connector_id, exc)

    def _apply_client_config(self, cfg: dict[str, Any]) -> None:
        ping = cfg.get("PingInterval")
        if isinstance(ping, (int, float)) and ping >= 10:
            self._ping_interval = float(ping)
        recon = cfg.get("ReconnectInterval")
        if isinstance(recon, (int, float)) and recon >= 3:
            self._reconnect_interval = min(float(recon), 60.0)

    async def run_forever(self) -> None:
        attempt = 0
        try:
            while True:
                try:
                    await update_bot_runtime_status(self.connector_id, state="connecting", last_error="")
                    bot_name = ""
                    try:
                        bot_info = await self.client.get_bot_info()
                        bot_name = str(bot_info.get("app_name") or "")
                    except Exception:
                        pass
                    ws_url, client_cfg = await self.client.negotiate_ws_endpoint()
                    self._apply_client_config(client_cfg)
                    parsed_qs = parse_qs(urlparse(ws_url).query)
                    service_id = int((parsed_qs.get("service_id") or ["0"])[0])
                    attempt = 0
                    await self._consume_socket(ws_url, service_id, bot_name)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    attempt += 1
                    err_text = str(exc)[:300]
                    logger.warning(
                        "Feishu WebSocket disconnected: connector=%s attempt=%s error=%s",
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

    async def _consume_socket(self, ws_url: str, service_id: int, bot_name: str) -> None:
        async with websockets.connect(ws_url, ping_interval=None, max_size=8 * 1024 * 1024) as ws:
            now = datetime.utcnow()
            await update_bot_runtime_status(
                self.connector_id,
                state="connected",
                connected_at=now,
                last_heartbeat_at=now,
                last_error="",
                bot_name=bot_name,
            )
            ping_task = asyncio.create_task(self._ping_loop(ws, service_id))
            try:
                async for raw in ws:
                    if isinstance(raw, str):
                        raw = raw.encode("utf-8")
                    await self._handle_raw_frame(ws, raw)
            finally:
                ping_task.cancel()
                try:
                    await ping_task
                except asyncio.CancelledError:
                    pass

    async def _ping_loop(self, ws: Any, service_id: int) -> None:
        while True:
            await asyncio.sleep(self._ping_interval)
            await ws.send(build_ping_frame(service_id))
            await update_bot_runtime_status(self.connector_id, last_heartbeat_at=datetime.utcnow())

    async def _handle_raw_frame(self, ws: Any, raw: bytes) -> None:
        started = time.monotonic()
        frame = decode_frame(raw)
        headers = frame.header_map()
        msg_type = headers.get(HEADER_TYPE, "")

        if frame.method == FRAME_METHOD_CONTROL:
            if msg_type == MSG_TYPE_PONG and frame.payload:
                try:
                    self._apply_client_config(json.loads(frame.payload.decode("utf-8")))
                except Exception:
                    pass
            return

        if frame.method != FRAME_METHOD_DATA:
            return

        total = int(headers.get(HEADER_SUM) or "1")
        seq = int(headers.get(HEADER_SEQ) or "0")
        message_id = headers.get(HEADER_MESSAGE_ID, "")
        payload_bytes = self._assembler.push(message_id, total, seq, frame.payload)
        if payload_bytes is None:
            return
        if frame.payload_encoding.lower() == "gzip":
            payload_bytes = gzip.decompress(payload_bytes)

        if msg_type in (MSG_TYPE_EVENT, MSG_TYPE_CARD, ""):
            try:
                event_json = json.loads(payload_bytes.decode("utf-8"))
            except Exception:
                event_json = None
            if isinstance(event_json, dict):
                await update_bot_runtime_status(self.connector_id, last_event_at=datetime.utcnow())
                self._spawn(event_json)

        elapsed_ms = max(1, int((time.monotonic() - started) * 1000))
        ack_frame = Pbbp2Frame(
            seq_id=frame.seq_id,
            log_id=frame.log_id,
            service=frame.service,
            method=FRAME_METHOD_DATA,
            headers=[*frame.headers, Pbbp2Header(key=HEADER_BIZ_RT, value=str(elapsed_ms))],
            payload_encoding=frame.payload_encoding,
            payload_type=frame.payload_type,
            payload=json.dumps({"code": 200}).encode("utf-8"),
        )
        await ws.send(encode_frame(ack_frame))
