from __future__ import annotations

import json
import time
import uuid
from typing import Any
from urllib.parse import quote

import httpx

from ..models import ExternalPrincipal

DEFAULT_FEISHU_DOMAIN = "https://open.feishu.cn"


class FeishuApiError(RuntimeError):
    def __init__(self, code: int, message: str, endpoint: str = "") -> None:
        super().__init__(f"Feishu API error {code} on {endpoint}: {message}")
        self.code = code
        self.feishu_message = message
        self.endpoint = endpoint


class FeishuRuntimeClient:
    """Async runtime client for Feishu OAuth/OIDC, Contact enrichment, IM, CardKit v1, and WS bootstrap."""

    def __init__(self, app_id: str, app_secret: str, domain: str = DEFAULT_FEISHU_DOMAIN) -> None:
        self.app_id = app_id.strip()
        self.app_secret = app_secret.strip()
        self.domain = (domain.strip() or DEFAULT_FEISHU_DOMAIN).rstrip("/")
        self._tenant_token = ""
        self._tenant_expires_at = 0.0
        self._app_token = ""
        self._app_expires_at = 0.0
        self._http: httpx.AsyncClient | None = None

    def _client(self) -> httpx.AsyncClient:
        if self._http is None or self._http.is_closed:
            self._http = httpx.AsyncClient(
                timeout=20.0,
                limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            )
        return self._http

    async def aclose(self) -> None:
        if self._http is not None and not self._http.is_closed:
            await self._http.aclose()

    def build_authorize_url(self, redirect_uri: str, state: str) -> str:
        return (
            f"{self.domain}/open-apis/authen/v1/authorize"
            f"?app_id={quote(self.app_id, safe='')}"
            f"&redirect_uri={quote(redirect_uri, safe='')}"
            f"&state={quote(state, safe='')}"
        )

    async def get_tenant_access_token(self, *, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._tenant_token and now < self._tenant_expires_at:
            return self._tenant_token
        resp = await self._client().post(
            f"{self.domain}/open-apis/auth/v3/tenant_access_token/internal",
            json={"app_id": self.app_id, "app_secret": self.app_secret},
        )
        resp.raise_for_status()
        payload = resp.json()
        code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "token_failed"), "tenant_access_token")
        self._tenant_token = str(payload.get("tenant_access_token") or "")
        self._tenant_expires_at = now + max(60, int(payload.get("expire") or 7200) - 300)
        return self._tenant_token

    async def get_app_access_token(self, *, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._app_token and now < self._app_expires_at:
            return self._app_token
        resp = await self._client().post(
            f"{self.domain}/open-apis/auth/v3/app_access_token/internal",
            json={"app_id": self.app_id, "app_secret": self.app_secret},
        )
        resp.raise_for_status()
        payload = resp.json()
        code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "app_token_failed"), "app_access_token")
        self._app_token = str(payload.get("app_access_token") or payload.get("tenant_access_token") or "")
        self._app_expires_at = now + max(60, int(payload.get("expire") or 7200) - 300)
        return self._app_token

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        bearer_token: str = "",
    ) -> dict[str, Any]:
        use_tenant = not bearer_token
        token = bearer_token or await self.get_tenant_access_token()
        url = f"{self.domain}{path}"
        client = self._client()
        resp = await client.request(
            method,
            url,
            params=params,
            json=json_body,
            headers={"Authorization": f"Bearer {token}"},
        )
        payload = resp.json()
        code = int(payload.get("code", -1))
        if use_tenant and code in (99991663, 99991661):
            token = await self.get_tenant_access_token(force_refresh=True)
            resp = await client.request(
                method,
                url,
                params=params,
                json=json_body,
                headers={"Authorization": f"Bearer {token}"},
            )
            payload = resp.json()
            code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "api_error"), path)
        return dict(payload.get("data") or payload.get("bot") or {})

    async def exchange_code_for_principal(self, code: str) -> ExternalPrincipal:
        app_token = await self.get_app_access_token()
        try:
            token_data = await self._request(
                "POST",
                "/open-apis/authen/v1/oidc/access_token",
                json_body={"grant_type": "authorization_code", "code": code},
                bearer_token=app_token,
            )
        except FeishuApiError:
            token_data = await self._request(
                "POST",
                "/open-apis/authen/v1/access_token",
                json_body={"grant_type": "authorization_code", "code": code},
                bearer_token=app_token,
            )
        user_access_token = str(token_data.get("access_token") or "")
        if not user_access_token:
            raise FeishuApiError(-1, "missing_user_access_token", "oidc/access_token")
        info = await self._request("GET", "/open-apis/authen/v1/user_info", bearer_token=user_access_token)
        open_id = str(info.get("open_id") or "").strip()
        user_id = str(info.get("user_id") or "").strip()
        union_id = str(info.get("union_id") or "").strip()
        employee_no = str(info.get("employee_no") or "").strip()
        dept_ids: tuple[str, ...] = ()

        if open_id:
            contact_user = await self._try_get_contact_user(open_id)
            if contact_user:
                user_id = user_id or str(contact_user.get("user_id") or "").strip()
                union_id = union_id or str(contact_user.get("union_id") or "").strip()
                employee_no = employee_no or str(contact_user.get("employee_no") or "").strip()
                dept_ids = tuple(
                    str(d).strip() for d in list(contact_user.get("department_ids") or []) if str(d).strip()
                )
                if not info.get("mobile") and contact_user.get("mobile"):
                    info["mobile"] = contact_user["mobile"]
                if not (info.get("enterprise_email") or info.get("email")):
                    info["email"] = contact_user.get("enterprise_email") or contact_user.get("email") or ""

        provider_uid = open_id or user_id
        if not provider_uid:
            raise FeishuApiError(-1, "missing_feishu_user_identifier", "authen/v1/user_info")
        return ExternalPrincipal(
            provider="feishu",
            provider_user_id=provider_uid,
            name=str(info.get("name") or info.get("en_name") or provider_uid).strip(),
            external_user_id=user_id,
            open_id=open_id,
            union_id=union_id,
            employee_no=employee_no,
            mobile=str(info.get("mobile") or "").strip(),
            email=str(info.get("enterprise_email") or info.get("email") or "").strip(),
            avatar=str(info.get("avatar_big") or info.get("avatar_url") or "").strip(),
            tenant_key=str(info.get("tenant_key") or "").strip(),
            department_external_ids=dept_ids,
            raw_claims=info,
        )

    async def _try_get_contact_user(self, open_id: str) -> dict[str, Any]:
        try:
            data = await self._request(
                "GET",
                f"/open-apis/contact/v3/users/{open_id}",
                params={"user_id_type": "open_id", "department_id_type": "open_department_id"},
            )
            return dict(data.get("user") or {})
        except Exception:
            return {}

    async def resolve_sender_principal(
        self,
        *,
        open_id: str,
        user_id: str = "",
        union_id: str = "",
        tenant_key: str = "",
    ) -> ExternalPrincipal:
        contact = await self._try_get_contact_user(open_id) if open_id else {}
        avatar_obj = contact.get("avatar") if isinstance(contact.get("avatar"), dict) else {}
        provider_uid = open_id or user_id
        dept_ids = tuple(str(d).strip() for d in list(contact.get("department_ids") or []) if str(d).strip())
        return ExternalPrincipal(
            provider="feishu",
            provider_user_id=provider_uid,
            name=str(contact.get("name") or contact.get("en_name") or user_id or provider_uid).strip(),
            external_user_id=user_id or str(contact.get("user_id") or "").strip(),
            open_id=open_id,
            union_id=union_id or str(contact.get("union_id") or "").strip(),
            employee_no=str(contact.get("employee_no") or "").strip(),
            mobile=str(contact.get("mobile") or "").strip(),
            email=str(contact.get("enterprise_email") or contact.get("email") or "").strip(),
            avatar=str(avatar_obj.get("avatar_240") or avatar_obj.get("avatar_origin") or "").strip(),
            tenant_key=tenant_key,
            department_external_ids=dept_ids,
            raw_claims=contact,
        )

    async def get_bot_info(self) -> dict[str, Any]:
        return await self._request("GET", "/open-apis/bot/v3/info")

    async def negotiate_ws_endpoint(self) -> tuple[str, dict[str, Any]]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{self.domain}/callback/ws/endpoint",
                headers={"locale": "en"},
                json={"AppID": self.app_id, "AppSecret": self.app_secret},
            )
            resp.raise_for_status()
            payload = resp.json()
        code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "ws_endpoint_failed"), "/callback/ws/endpoint")
        data = dict(payload.get("data") or {})
        ws_url = str(data.get("URL") or data.get("url") or "").strip()
        if not ws_url:
            raise FeishuApiError(-1, "empty_ws_url", "/callback/ws/endpoint")
        return ws_url, dict(data.get("ClientConfig") or {})

    async def create_streaming_card(self, card_schema: dict[str, Any]) -> str:
        data = await self._request(
            "POST",
            "/open-apis/cardkit/v1/cards",
            json_body={"type": "card_json", "data": json.dumps(card_schema, ensure_ascii=False)},
        )
        return str(data.get("card_id") or "")

    async def stream_card_element(self, card_id: str, element_id: str, content: str, sequence: int) -> None:
        await self._request(
            "PUT",
            f"/open-apis/cardkit/v1/cards/{card_id}/elements/{element_id}/content",
            json_body={"content": content, "sequence": sequence, "uuid": uuid.uuid4().hex},
        )

    async def append_card_elements(self, card_id: str, elements: list[dict[str, Any]], sequence: int) -> None:
        await self._request(
            "POST",
            f"/open-apis/cardkit/v1/cards/{card_id}/elements",
            json_body={
                "type": "append",
                "elements": json.dumps(elements, ensure_ascii=False),
                "sequence": sequence,
                "uuid": uuid.uuid4().hex,
            },
        )

    async def update_card_settings(self, card_id: str, settings_payload: dict[str, Any], sequence: int) -> None:
        await self._request(
            "PATCH",
            f"/open-apis/cardkit/v1/cards/{card_id}/settings",
            json_body={
                "settings": json.dumps(settings_payload, ensure_ascii=False),
                "sequence": sequence,
                "uuid": uuid.uuid4().hex,
            },
        )

    async def send_card_message(
        self,
        *,
        chat_id: str,
        card_content: dict[str, Any],
        reply_to_message_id: str = "",
        reply_in_thread: bool = False,
    ) -> str:
        content_str = json.dumps(card_content, ensure_ascii=False)
        if reply_to_message_id:
            data = await self._request(
                "POST",
                f"/open-apis/im/v1/messages/{reply_to_message_id}/reply",
                json_body={
                    "msg_type": "interactive",
                    "content": content_str,
                    "reply_in_thread": bool(reply_in_thread),
                    "uuid": uuid.uuid4().hex,
                },
            )
        else:
            data = await self._request(
                "POST",
                "/open-apis/im/v1/messages",
                params={"receive_id_type": "chat_id"},
                json_body={
                    "receive_id": chat_id,
                    "msg_type": "interactive",
                    "content": content_str,
                    "uuid": uuid.uuid4().hex,
                },
            )
        return str(data.get("message_id") or "")

    async def patch_interactive_message(self, message_id: str, card_content: dict[str, Any]) -> None:
        await self._request(
            "PATCH",
            f"/open-apis/im/v1/messages/{message_id}",
            json_body={"content": json.dumps(card_content, ensure_ascii=False)},
        )

    @staticmethod
    def _feishu_file_type(file_name: str) -> str:
        ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
        if ext in ("doc", "docx"):
            return "doc"
        if ext in ("xls", "xlsx"):
            return "xls"
        if ext in ("ppt", "pptx"):
            return "ppt"
        if ext == "pdf":
            return "pdf"
        if ext == "opus":
            return "opus"
        if ext == "mp4":
            return "mp4"
        return "stream"

    async def upload_file(self, file_name: str, content: bytes) -> str:
        token = await self.get_tenant_access_token()
        url = f"{self.domain}/open-apis/im/v1/files"
        form_data = {"file_type": self._feishu_file_type(file_name), "file_name": file_name}
        files = {"file": (file_name, content, "application/octet-stream")}
        resp = await self._client().post(
            url,
            data=form_data,
            files=files,
            headers={"Authorization": f"Bearer {token}"},
        )
        payload = resp.json()
        code = int(payload.get("code", -1))
        if code in (99991663, 99991661):
            token = await self.get_tenant_access_token(force_refresh=True)
            resp = await self._client().post(
                url,
                data=form_data,
                files=files,
                headers={"Authorization": f"Bearer {token}"},
            )
            payload = resp.json()
            code = int(payload.get("code", -1))
        if code != 0:
            raise FeishuApiError(code, str(payload.get("msg") or "file_upload_failed"), "/open-apis/im/v1/files")
        return str((payload.get("data") or {}).get("file_key") or "")

    async def send_file_message(
        self,
        *,
        chat_id: str,
        file_key: str,
        reply_to_message_id: str = "",
        reply_in_thread: bool = False,
    ) -> str:
        content_str = json.dumps({"file_key": file_key}, ensure_ascii=False)
        if reply_to_message_id:
            data = await self._request(
                "POST",
                f"/open-apis/im/v1/messages/{reply_to_message_id}/reply",
                json_body={
                    "msg_type": "file",
                    "content": content_str,
                    "reply_in_thread": bool(reply_in_thread),
                    "uuid": uuid.uuid4().hex,
                },
            )
        else:
            data = await self._request(
                "POST",
                "/open-apis/im/v1/messages",
                params={"receive_id_type": "chat_id"},
                json_body={
                    "receive_id": chat_id,
                    "msg_type": "file",
                    "content": content_str,
                    "uuid": uuid.uuid4().hex,
                },
            )
        return str(data.get("message_id") or "")
