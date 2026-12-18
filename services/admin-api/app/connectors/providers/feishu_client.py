from __future__ import annotations

import time
from typing import Any

import httpx

DEFAULT_FEISHU_DOMAIN = "https://open.feishu.cn"


class FeishuApiError(RuntimeError):
    def __init__(self, code: int, message: str, endpoint: str = "") -> None:
        super().__init__(f"Feishu API error {code} on {endpoint}: {message}")
        self.code = code
        self.feishu_message = message
        self.endpoint = endpoint


class FeishuAdminClient:
    """Async Feishu Open Platform client for control-plane probes and Contact v3 sync."""

    def __init__(self, app_id: str, app_secret: str, domain: str = DEFAULT_FEISHU_DOMAIN) -> None:
        self.app_id = app_id.strip()
        self.app_secret = app_secret.strip()
        self.domain = (domain.strip() or DEFAULT_FEISHU_DOMAIN).rstrip("/")
        self._tenant_token = ""
        self._token_expires_at = 0.0

    async def get_tenant_access_token(self, *, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._tenant_token and now < self._token_expires_at:
            return self._tenant_token
        url = f"{self.domain}/open-apis/auth/v3/tenant_access_token/internal"
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                url,
                json={"app_id": self.app_id, "app_secret": self.app_secret},
            )
            resp.raise_for_status()
            payload = resp.json()
        code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "token_error"), "tenant_access_token")
        token = str(payload.get("tenant_access_token") or "")
        ttl = max(60, int(payload.get("expire") or 7200) - 300)
        self._tenant_token = token
        self._token_expires_at = now + ttl
        return token

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        token = await self.get_tenant_access_token()
        url = f"{self.domain}{path}"
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.request(
                method,
                url,
                params=params,
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code >= 500:
                resp.raise_for_status()
            payload = resp.json()
        code = int(payload.get("code", -1))
        if code in (99991663, 99991661):
            token = await self.get_tenant_access_token(force_refresh=True)
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.request(
                    method,
                    url,
                    params=params,
                    headers={"Authorization": f"Bearer {token}"},
                )
                payload = resp.json()
            code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "api_error"), path)
        return dict(payload.get("data") or payload.get("bot") or {})

    async def get_bot_info(self) -> dict[str, Any]:
        token = await self.get_tenant_access_token()
        url = f"{self.domain}/open-apis/bot/v3/info"
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
            payload = resp.json()
        code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "bot_unavailable"), "/open-apis/bot/v3/info")
        return dict(payload.get("bot") or payload.get("data") or {})

    async def get_contact_scopes(self) -> dict[str, Any]:
        return await self._request(
            "GET",
            "/open-apis/contact/v3/scopes",
            params={"user_id_type": "open_id", "department_id_type": "open_department_id", "page_size": 100},
        )

    async def get_department(self, department_id: str) -> dict[str, Any]:
        data = await self._request(
            "GET",
            f"/open-apis/contact/v3/departments/{department_id}",
            params={"department_id_type": "open_department_id", "user_id_type": "open_id"},
        )
        return dict(data.get("department") or {})

    async def list_child_departments(self, parent_department_id: str, *, fetch_child: bool = True) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        page_token = ""
        while True:
            params: dict[str, Any] = {
                "department_id_type": "open_department_id",
                "user_id_type": "open_id",
                "fetch_child": "true" if fetch_child else "false",
                "page_size": 50,
            }
            if page_token:
                params["page_token"] = page_token
            data = await self._request(
                "GET",
                f"/open-apis/contact/v3/departments/{parent_department_id}/children",
                params=params,
            )
            batch = data.get("items")
            if isinstance(batch, list):
                items.extend(batch)
            if not data.get("has_more") or not data.get("page_token"):
                break
            page_token = str(data["page_token"])
        return items

    async def list_department_users(self, department_id: str) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        page_token = ""
        while True:
            params: dict[str, Any] = {
                "department_id": department_id,
                "department_id_type": "open_department_id",
                "user_id_type": "open_id",
                "page_size": 50,
            }
            if page_token:
                params["page_token"] = page_token
            data = await self._request(
                "GET",
                "/open-apis/contact/v3/users/find_by_department",
                params=params,
            )
            batch = data.get("items")
            if isinstance(batch, list):
                items.extend(batch)
            if not data.get("has_more") or not data.get("page_token"):
                break
            page_token = str(data["page_token"])
        return items

    async def get_user(self, open_id: str) -> dict[str, Any]:
        data = await self._request(
            "GET",
            f"/open-apis/contact/v3/users/{open_id}",
            params={"user_id_type": "open_id", "department_id_type": "open_department_id"},
        )
        return dict(data.get("user") or {})
