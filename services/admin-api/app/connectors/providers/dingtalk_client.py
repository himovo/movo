from __future__ import annotations

import time
from typing import Any

import httpx

DINGTALK_OAPI_BASE = "https://oapi.dingtalk.com"
DINGTALK_OPENAPI_BASE = "https://api.dingtalk.com"


class DingTalkApiError(RuntimeError):
    def __init__(self, code: int | str, message: str, endpoint: str = "") -> None:
        super().__init__(f"DingTalk API error {code} on {endpoint}: {message}")
        self.code = code
        self.dingtalk_message = message
        self.endpoint = endpoint


class DingTalkAdminClient:
    """Async DingTalk Open Platform client for credential verification and directory sync."""

    def __init__(self, client_id: str, client_secret: str) -> None:
        self.client_id = client_id.strip()
        self.client_secret = client_secret.strip()
        self._oapi_token = ""
        self._oapi_expires_at = 0.0
        self._openapi_token = ""
        self._openapi_expires_at = 0.0

    async def get_oapi_access_token(self, *, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._oapi_token and now < self._oapi_expires_at:
            return self._oapi_token
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{DINGTALK_OAPI_BASE}/gettoken",
                params={"appkey": self.client_id, "appsecret": self.client_secret},
            )
            resp.raise_for_status()
            payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise DingTalkApiError(errcode, str(payload.get("errmsg") or "token_error"), "/gettoken")
        token = str(payload.get("access_token") or "")
        ttl = max(60, int(payload.get("expires_in") or 7200) - 300)
        self._oapi_token = token
        self._oapi_expires_at = now + ttl
        return token

    async def get_openapi_access_token(self, *, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._openapi_token and now < self._openapi_expires_at:
            return self._openapi_token
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{DINGTALK_OPENAPI_BASE}/v1.0/oauth2/accessToken",
                json={"appKey": self.client_id, "appSecret": self.client_secret},
            )
            if resp.status_code >= 500:
                resp.raise_for_status()
            payload = resp.json()
        token = str(payload.get("accessToken") or "")
        if not token:
            raise DingTalkApiError(
                str(payload.get("code") or resp.status_code),
                str(payload.get("message") or "access_token_error"),
                "/v1.0/oauth2/accessToken",
            )
        ttl = max(60, int(payload.get("expireIn") or 7200) - 300)
        self._openapi_token = token
        self._openapi_expires_at = now + ttl
        return token

    async def probe_stream_gateway(self) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{DINGTALK_OPENAPI_BASE}/v1.0/gateway/connections/open",
                json={
                    "clientId": self.client_id,
                    "clientSecret": self.client_secret,
                    "subscriptions": [
                        {"type": "EVENT", "topic": "*"},
                        {"type": "CALLBACK", "topic": "/v1.0/im/bot/messages/get"},
                    ],
                    "ua": "movo-dingtalk-admin-probe/1.0",
                },
            )
            if resp.status_code >= 500:
                resp.raise_for_status()
            payload = resp.json()
        if not payload.get("endpoint") or not payload.get("ticket"):
            raise DingTalkApiError(
                str(payload.get("code") or resp.status_code),
                str(payload.get("message") or "stream_gateway_unavailable"),
                "/v1.0/gateway/connections/open",
            )
        return dict(payload)

    async def _oapi_call(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        token = await self.get_oapi_access_token()
        url = f"{DINGTALK_OAPI_BASE}{path}"
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.request(method, url, params={"access_token": token}, json=json_body)
            if resp.status_code >= 500:
                resp.raise_for_status()
            payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode in (40014, 41001, 42001, 88):
            token = await self.get_oapi_access_token(force_refresh=True)
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.request(method, url, params={"access_token": token}, json=json_body)
                payload = resp.json()
            errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise DingTalkApiError(errcode, str(payload.get("errmsg") or "api_error"), path)
        return dict(payload)

    async def get_auth_scopes(self) -> dict[str, Any]:
        return await self._oapi_call("GET", "/auth/scopes")

    async def get_department(self, dept_id: int | str) -> dict[str, Any]:
        payload = await self._oapi_call(
            "POST",
            "/topapi/v2/department/get",
            json_body={"dept_id": int(dept_id), "language": "zh_CN"},
        )
        return dict(payload.get("result") or {})

    async def list_sub_departments(self, dept_id: int | str) -> list[dict[str, Any]]:
        payload = await self._oapi_call(
            "POST",
            "/topapi/v2/department/listsub",
            json_body={"dept_id": int(dept_id), "language": "zh_CN"},
        )
        result = payload.get("result")
        return [item for item in result if isinstance(item, dict)] if isinstance(result, list) else []

    async def list_department_users(self, dept_id: int | str) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        cursor = 0
        while True:
            payload = await self._oapi_call(
                "POST",
                "/topapi/v2/user/list",
                json_body={"dept_id": int(dept_id), "cursor": cursor, "size": 100, "language": "zh_CN"},
            )
            result = payload.get("result") if isinstance(payload.get("result"), dict) else {}
            batch = result.get("list")
            if isinstance(batch, list):
                items.extend(item for item in batch if isinstance(item, dict))
            if not result.get("has_more") or result.get("next_cursor") is None:
                break
            cursor = int(result["next_cursor"])
        return items

    async def get_user(self, userid: str) -> dict[str, Any]:
        payload = await self._oapi_call(
            "POST",
            "/topapi/v2/user/get",
            json_body={"userid": userid, "language": "zh_CN"},
        )
        return dict(payload.get("result") or {})
