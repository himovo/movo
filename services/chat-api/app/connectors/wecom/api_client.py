from __future__ import annotations

import time
from typing import Any
from urllib.parse import quote

import httpx

from ..models import ExternalPrincipal

WECOM_API_BASE = "https://qyapi.weixin.qq.com"
WECOM_OAUTH_AUTHORIZE = "https://open.weixin.qq.com/connect/oauth2/authorize"
WECOM_QR_SSO_LOGIN = "https://login.work.weixin.qq.com/wwlogin/sso/login"


class WeComApiError(RuntimeError):
    def __init__(self, code: int | str, message: str, endpoint: str = "") -> None:
        super().__init__(f"WeCom API error {code} on {endpoint}: {message}")
        self.code = code
        self.wecom_message = message
        self.endpoint = endpoint


def _extract_wecom_employee_no(raw: dict[str, Any]) -> str:
    extattr = raw.get("extattr") if isinstance(raw.get("extattr"), dict) else {}
    for attr in list(extattr.get("attrs") or []):
        if not isinstance(attr, dict):
            continue
        attr_name = str(attr.get("name") or "").strip().lower()
        if attr_name in ("employee_no", "employeeno", "job_number", "work_no", "emp_no"):
            val = str(attr.get("value") or (attr.get("text") or {}).get("value") or "").strip()
            if val:
                return val
    return ""


class WeComRuntimeClient:
    """Async runtime client for WeCom Workbench OAuth, Browser QR SSO, and IM delivery."""

    def __init__(
        self,
        *,
        corp_id: str,
        agent_id: str,
        corp_secret: str,
        contact_secret: str = "",
    ) -> None:
        self.corp_id = corp_id.strip()
        self.agent_id = str(agent_id).strip()
        self.corp_secret = corp_secret.strip()
        self.contact_secret = contact_secret.strip()
        self._app_token = ""
        self._app_expires_at = 0.0
        self._contact_token = ""
        self._contact_expires_at = 0.0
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

    def build_authorize_url(self, redirect_uri: str, state: str, *, user_agent: str = "") -> str:
        ua_lower = user_agent.lower()
        if "wxwork" in ua_lower or "micromessenger" in ua_lower:
            scope = "snsapi_privateinfo" if self.agent_id else "snsapi_base"
            return (
                f"{WECOM_OAUTH_AUTHORIZE}"
                f"?appid={quote(self.corp_id, safe='')}"
                f"&redirect_uri={quote(redirect_uri, safe='')}"
                f"&response_type=code"
                f"&scope={scope}"
                f"&agentid={quote(self.agent_id, safe='')}"
                f"&state={quote(state, safe='')}"
                "#wechat_redirect"
            )
        return (
            f"{WECOM_QR_SSO_LOGIN}"
            f"?login_type=CorpApp"
            f"&appid={quote(self.corp_id, safe='')}"
            f"&agentid={quote(self.agent_id, safe='')}"
            f"&redirect_uri={quote(redirect_uri, safe='')}"
            f"&state={quote(state, safe='')}"
        )

    async def _fetch_token(self, secret: str) -> tuple[str, float]:
        resp = await self._client().get(
            f"{WECOM_API_BASE}/cgi-bin/gettoken",
            params={"corpid": self.corp_id, "corpsecret": secret},
        )
        resp.raise_for_status()
        payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise WeComApiError(errcode, str(payload.get("errmsg") or "token_failed"), "/cgi-bin/gettoken")
        ttl = max(60, int(payload.get("expires_in") or 7200) - 300)
        return str(payload.get("access_token") or ""), time.monotonic() + ttl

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

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        use_contact_token: bool = False,
    ) -> dict[str, Any]:
        token = await (self.get_contact_access_token() if use_contact_token else self.get_app_access_token())
        merged_params = {"access_token": token, **(params or {})}
        resp = await self._client().request(
            method,
            f"{WECOM_API_BASE}{path}",
            params=merged_params,
            json=json_body,
        )
        payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode in (40014, 42001, 41001):
            token = await (
                self.get_contact_access_token(force_refresh=True)
                if use_contact_token
                else self.get_app_access_token(force_refresh=True)
            )
            merged_params["access_token"] = token
            resp = await self._client().request(
                method,
                f"{WECOM_API_BASE}{path}",
                params=merged_params,
                json=json_body,
            )
            payload = resp.json()
            errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise WeComApiError(errcode, str(payload.get("errmsg") or "api_error"), path)
        return dict(payload)

    async def _try_get_user_detail(self, userid: str) -> dict[str, Any]:
        if not userid:
            return {}
        for use_contact in (False, True) if not self.contact_secret else (True, False):
            try:
                return await self._request("GET", "/cgi-bin/user/get", params={"userid": userid}, use_contact_token=use_contact)
            except Exception:
                continue
        return {}

    async def _try_get_private_user_detail(self, user_ticket: str) -> dict[str, Any]:
        if not user_ticket:
            return {}
        try:
            return await self._request(
                "POST",
                "/cgi-bin/auth/getuserdetail",
                json_body={"user_ticket": user_ticket},
            )
        except Exception:
            return {}

    async def _request_get(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        return await self._request("GET", path, params=params)

    async def exchange_code_for_principal(self, code: str) -> ExternalPrincipal:
        try:
            auth_info = await self._request_get("/cgi-bin/auth/getuserinfo", {"code": code})
        except WeComApiError:
            auth_info = await self._request_get("/cgi-bin/user/getuserinfo", {"code": code})

        userid = str(auth_info.get("userid") or auth_info.get("UserId") or "").strip()
        open_id = str(auth_info.get("openid") or auth_info.get("OpenId") or "").strip()
        user_ticket = str(auth_info.get("user_ticket") or "").strip()
        provider_uid = userid or open_id
        if not provider_uid:
            raise WeComApiError("missing_userid", "WeCom user identity missing in auth response", "/cgi-bin/auth/getuserinfo")

        detail = await self._try_get_user_detail(userid) if userid else {}
        private_detail = await self._try_get_private_user_detail(user_ticket) if user_ticket else {}
        merged_detail = {**detail, **{k: v for k, v in private_detail.items() if v}}
        dept_ids = tuple(
            "0" if str(d).strip() == "1" else str(d).strip()
            for d in list(merged_detail.get("department") or [])
            if str(d).strip()
        )
        return ExternalPrincipal(
            provider="wecom",
            provider_user_id=provider_uid,
            name=str(merged_detail.get("name") or merged_detail.get("alias") or provider_uid).strip(),
            external_user_id=userid,
            open_id=str(merged_detail.get("open_userid") or open_id or userid).strip(),
            union_id="",
            employee_no=_extract_wecom_employee_no(merged_detail),
            mobile=str(merged_detail.get("mobile") or "").strip(),
            email=str(merged_detail.get("biz_mail") or merged_detail.get("email") or "").strip(),
            avatar=str(merged_detail.get("avatar") or merged_detail.get("thumb_avatar") or "").strip(),
            tenant_key=self.corp_id,
            department_external_ids=dept_ids,
            raw_claims=merged_detail or auth_info,
        )

    async def resolve_sender_principal(self, userid: str) -> ExternalPrincipal:
        detail: dict[str, Any] = {}
        if self.corp_id and self.corp_secret and userid:
            try:
                detail = await self._request(
                    "GET",
                    "/cgi-bin/user/get",
                    params={"userid": userid},
                    use_contact_token=bool(self.contact_secret),
                )
            except Exception:
                try:
                    detail = await self._request("GET", "/cgi-bin/user/get", params={"userid": userid})
                except Exception:
                    detail = {}

        dept_ids = tuple(
            "0" if str(d).strip() == "1" else str(d).strip()
            for d in list(detail.get("department") or [])
            if str(d).strip()
        )
        return ExternalPrincipal(
            provider="wecom",
            provider_user_id=userid,
            name=str(detail.get("name") or detail.get("alias") or userid).strip(),
            external_user_id=userid,
            open_id=str(detail.get("open_userid") or userid).strip(),
            union_id="",
            employee_no=_extract_wecom_employee_no(detail),
            mobile=str(detail.get("mobile") or "").strip(),
            email=str(detail.get("biz_mail") or detail.get("email") or "").strip(),
            avatar=str(detail.get("avatar") or detail.get("thumb_avatar") or "").strip(),
            tenant_key=self.corp_id,
            department_external_ids=dept_ids,
            raw_claims=detail,
        )

    async def send_app_markdown(self, userid: str, markdown_content: str) -> None:
        encoded = markdown_content.encode("utf-8")
        if len(encoded) > 2000:
            markdown_content = encoded[:1980].decode("utf-8", errors="ignore") + "\n..."
        await self._request(
            "POST",
            "/cgi-bin/message/send",
            json_body={
                "touser": userid,
                "msgtype": "markdown",
                "agentid": int(self.agent_id) if self.agent_id.isdigit() else self.agent_id,
                "markdown": {"content": markdown_content},
            },
        )

    async def upload_media_file(self, file_name: str, content: bytes) -> str:
        token = await self.get_app_access_token()
        resp = await self._client().post(
            f"{WECOM_API_BASE}/cgi-bin/media/upload",
            params={"access_token": token, "type": "file"},
            files={"media": (file_name, content, "application/octet-stream")},
        )
        payload = resp.json()
        if int(payload.get("errcode", 0)) != 0:
            raise WeComApiError(
                int(payload.get("errcode", -1)),
                str(payload.get("errmsg") or "media_upload_failed"),
                "/cgi-bin/media/upload",
            )
        return str(payload.get("media_id") or "")

    async def send_app_file(self, userid: str, media_id: str) -> None:
        await self._request(
            "POST",
            "/cgi-bin/message/send",
            json_body={
                "touser": userid,
                "msgtype": "file",
                "agentid": int(self.agent_id) if self.agent_id.isdigit() else self.agent_id,
                "file": {"media_id": media_id},
            },
        )

    async def post_response_url(self, response_url: str, body: dict[str, Any]) -> None:
        resp = await self._client().post(response_url, json=body)
        if resp.status_code >= 400:
            raise WeComApiError(resp.status_code, resp.text[:200], "response_url")
