from __future__ import annotations

import asyncio
import base64
import json
import os
import ssl
import struct
import time
import uuid
from typing import Any
from urllib.parse import urlparse

import certifi
import httpx

WECOM_API_BASE = "https://qyapi.weixin.qq.com"
WECOM_AIBOT_WS_URL = "wss://openws.work.weixin.qq.com"


class WeComApiError(RuntimeError):
    def __init__(self, code: int | str, message: str, endpoint: str = "") -> None:
        super().__init__(f"WeCom API error {code} on {endpoint}: {message}")
        self.code = code
        self.wecom_message = message
        self.endpoint = endpoint


async def probe_wecom_aibot_ws(bot_id: str, secret: str, ws_url: str = WECOM_AIBOT_WS_URL) -> dict[str, Any]:
    """Perform a dependency-free RFC 6455 TLS probe for WeCom Intelligent Bot credentials."""
    parsed = urlparse(ws_url)
    host = parsed.hostname or "openws.work.weixin.qq.com"
    port = parsed.port or (443 if parsed.scheme == "wss" else 80)
    path = parsed.path or "/"
    ssl_ctx: ssl.SSLContext | None = None
    if parsed.scheme == "wss":
        ssl_ctx = ssl.create_default_context(cafile=certifi.where())

    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(host, port, ssl=ssl_ctx, server_hostname=host if ssl_ctx else None),
        timeout=8.0,
    )
    try:
        ws_key = base64.b64encode(os.urandom(16)).decode("ascii")
        handshake = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {ws_key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        writer.write(handshake.encode("ascii"))
        await writer.drain()
        header_bytes = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=6.0)
        status_line = header_bytes.split(b"\r\n", 1)[0].decode("latin-1", errors="replace")
        if " 101 " not in status_line:
            raise WeComApiError("ws_handshake_failed", status_line, ws_url)

        req_id = f"probe_{uuid.uuid4().hex[:12]}"
        payload_bytes = json.dumps(
            {
                "cmd": "aibot_subscribe",
                "headers": {"req_id": req_id},
                "body": {"bot_id": bot_id.strip(), "secret": secret.strip()},
            }
        ).encode("utf-8")
        mask = os.urandom(4)
        length = len(payload_bytes)
        frame = bytearray([0x81])
        if length < 126:
            frame.append(0x80 | length)
        else:
            frame.append(0x80 | 126)
            frame.extend(struct.pack("!H", length))
        frame.extend(mask)
        frame.extend(bytes(b ^ mask[idx % 4] for idx, b in enumerate(payload_bytes)))
        writer.write(bytes(frame))
        await writer.drain()

        first_two = await asyncio.wait_for(reader.readexactly(2), timeout=6.0)
        plen = first_two[1] & 0x7F
        if plen == 126:
            plen = struct.unpack("!H", await asyncio.wait_for(reader.readexactly(2), timeout=6.0))[0]
        elif plen == 127:
            plen = struct.unpack("!Q", await asyncio.wait_for(reader.readexactly(8), timeout=6.0))[0]
        masked = bool(first_two[1] & 0x80)
        server_mask = await asyncio.wait_for(reader.readexactly(4), timeout=6.0) if masked else b""
        raw_data = await asyncio.wait_for(reader.readexactly(plen), timeout=6.0)
        if masked:
            raw_data = bytes(b ^ server_mask[idx % 4] for idx, b in enumerate(raw_data))
        ack = json.loads(raw_data.decode("utf-8", errors="replace"))
        errcode = int(ack.get("errcode", -1))
        if errcode != 0:
            raise WeComApiError(errcode, str(ack.get("errmsg") or "aibot_subscribe_failed"), "aibot_subscribe")
        return dict(ack)
    finally:
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass


class WeComAdminClient:
    """Async WeCom Open Platform client for self-built app verification and directory sync."""

    def __init__(self, corp_id: str, corp_secret: str, contact_secret: str = "") -> None:
        self.corp_id = corp_id.strip()
        self.corp_secret = corp_secret.strip()
        self.contact_secret = contact_secret.strip()
        self._app_token = ""
        self._app_expires_at = 0.0
        self._contact_token = ""
        self._contact_expires_at = 0.0

    async def _fetch_token(self, secret: str) -> tuple[str, float]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{WECOM_API_BASE}/cgi-bin/gettoken",
                params={"corpid": self.corp_id, "corpsecret": secret},
            )
            resp.raise_for_status()
            payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise WeComApiError(errcode, str(payload.get("errmsg") or "token_error"), "/cgi-bin/gettoken")
        token = str(payload.get("access_token") or "")
        ttl = max(60, int(payload.get("expires_in") or 7200) - 300)
        return token, time.monotonic() + ttl

    async def get_app_access_token(self, *, force_refresh: bool = False) -> str:
        if not force_refresh and self._app_token and time.monotonic() < self._app_expires_at:
            return self._app_token
        self._app_token, self._app_expires_at = await self._fetch_token(self.corp_secret)
        return self._app_token

    async def get_contact_access_token(self, *, force_refresh: bool = False) -> str:
        if not self.contact_secret:
            return await self.get_app_access_token(force_refresh=force_refresh)
        if not force_refresh and self._contact_token and time.monotonic() < self._contact_expires_at:
            return self._contact_token
        self._contact_token, self._contact_expires_at = await self._fetch_token(self.contact_secret)
        return self._contact_token

    async def _call(
        self,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        use_contact_token: bool = False,
    ) -> dict[str, Any]:
        token = await (self.get_contact_access_token() if use_contact_token else self.get_app_access_token())
        merged_params = {"access_token": token, **(params or {})}
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.get(f"{WECOM_API_BASE}{path}", params=merged_params)
            if resp.status_code >= 500:
                resp.raise_for_status()
            payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode in (40014, 42001, 41001):
            token = await (
                self.get_contact_access_token(force_refresh=True)
                if use_contact_token
                else self.get_app_access_token(force_refresh=True)
            )
            merged_params["access_token"] = token
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.get(f"{WECOM_API_BASE}{path}", params=merged_params)
                payload = resp.json()
            errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise WeComApiError(errcode, str(payload.get("errmsg") or "api_error"), path)
        return dict(payload)

    async def get_agent_info(self, agent_id: str | int) -> dict[str, Any]:
        return await self._call("/cgi-bin/agent/get", params={"agentid": str(agent_id).strip()})

    async def list_departments(self, root_id: str = "") -> list[dict[str, Any]]:
        params: dict[str, Any] = {}
        if root_id and root_id not in ("0", "1"):
            params["id"] = root_id
        try:
            payload = await self._call("/cgi-bin/department/list", params=params, use_contact_token=True)
            items = payload.get("department")
        except WeComApiError:
            payload = await self._call("/cgi-bin/department/simplelist", params=params, use_contact_token=True)
            items = payload.get("department_id")
        return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []

    async def list_department_users(self, dept_id: str | int) -> list[dict[str, Any]]:
        params = {"department_id": str(dept_id), "fetch_child": 0}
        try:
            payload = await self._call("/cgi-bin/user/list", params=params, use_contact_token=True)
            users = payload.get("userlist")
            return [u for u in users if isinstance(u, dict)] if isinstance(users, list) else []
        except WeComApiError:
            payload = await self._call("/cgi-bin/user/simplelist", params=params, use_contact_token=True)
            simple = [u for u in list(payload.get("userlist") or []) if isinstance(u, dict)]
            enriched: list[dict[str, Any]] = []
            for item in simple:
                uid = str(item.get("userid") or "").strip()
                if not uid:
                    continue
                try:
                    detail = await self.get_user(uid)
                    enriched.append({**item, **detail})
                except WeComApiError:
                    enriched.append(item)
            return enriched

    async def get_user(self, userid: str) -> dict[str, Any]:
        try:
            return await self._call("/cgi-bin/user/get", params={"userid": userid}, use_contact_token=True)
        except WeComApiError:
            return await self._call("/cgi-bin/user/get", params={"userid": userid}, use_contact_token=False)
