from __future__ import annotations

import json
import time
import uuid
from typing import Any
from urllib.parse import quote, quote_plus

import httpx

from ..models import ExternalPrincipal

DINGTALK_OAPI_BASE = "https://oapi.dingtalk.com"
DINGTALK_OPENAPI_BASE = "https://api.dingtalk.com"
DINGTALK_LOGIN_URL = "https://login.dingtalk.com/oauth2/auth"


class DingTalkApiError(RuntimeError):
    def __init__(self, code: int | str, message: str, endpoint: str = "") -> None:
        super().__init__(f"DingTalk API error {code} on {endpoint}: {message}")
        self.code = code
        self.dingtalk_message = message
        self.endpoint = endpoint


class DingTalkRuntimeClient:
    """Async runtime client for DingTalk SSO, Stream gateway, AI Cards, and IM delivery."""

    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        corp_id: str = "",
        robot_code: str = "",
        card_template_id: str = "",
    ) -> None:
        self.client_id = client_id.strip()
        self.client_secret = client_secret.strip()
        self.corp_id = corp_id.strip()
        self.robot_code = (robot_code.strip() or self.client_id)
        self.card_template_id = card_template_id.strip()
        self._oapi_token = ""
        self._oapi_expires_at = 0.0
        self._openapi_token = ""
        self._openapi_expires_at = 0.0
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
            f"{DINGTALK_LOGIN_URL}"
            f"?redirect_uri={quote(redirect_uri, safe='')}"
            f"&response_type=code"
            f"&client_id={quote(self.client_id, safe='')}"
            f"&scope=openid%20corpid"
            f"&state={quote(state, safe='')}"
            f"&prompt=consent"
        )

    async def get_oapi_access_token(self, *, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._oapi_token and now < self._oapi_expires_at:
            return self._oapi_token
        resp = await self._client().get(
            f"{DINGTALK_OAPI_BASE}/gettoken",
            params={"appkey": self.client_id, "appsecret": self.client_secret},
        )
        resp.raise_for_status()
        payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise DingTalkApiError(errcode, str(payload.get("errmsg") or "token_failed"), "/gettoken")
        self._oapi_token = str(payload.get("access_token") or "")
        self._oapi_expires_at = now + max(60, int(payload.get("expires_in") or 7200) - 300)
        return self._oapi_token

    async def get_openapi_access_token(self, *, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._openapi_token and now < self._openapi_expires_at:
            return self._openapi_token
        resp = await self._client().post(
            f"{DINGTALK_OPENAPI_BASE}/v1.0/oauth2/accessToken",
            json={"appKey": self.client_id, "appSecret": self.client_secret},
        )
        payload = resp.json()
        token = str(payload.get("accessToken") or "")
        if not token:
            raise DingTalkApiError(
                str(payload.get("code") or resp.status_code),
                str(payload.get("message") or "openapi_token_failed"),
                "/v1.0/oauth2/accessToken",
            )
        self._openapi_token = token
        self._openapi_expires_at = now + max(60, int(payload.get("expireIn") or 7200) - 300)
        return self._openapi_token

    async def _oapi_post(self, path: str, json_body: dict[str, Any]) -> dict[str, Any]:
        token = await self.get_oapi_access_token()
        resp = await self._client().post(
            f"{DINGTALK_OAPI_BASE}{path}",
            params={"access_token": token},
            json=json_body,
        )
        payload = resp.json()
        errcode = int(payload.get("errcode", -1))
        if errcode in (40014, 41001, 42001, 88):
            token = await self.get_oapi_access_token(force_refresh=True)
            resp = await self._client().post(
                f"{DINGTALK_OAPI_BASE}{path}",
                params={"access_token": token},
                json=json_body,
            )
            payload = resp.json()
            errcode = int(payload.get("errcode", -1))
        if errcode != 0:
            raise DingTalkApiError(errcode, str(payload.get("errmsg") or "oapi_error"), path)
        return dict(payload)

    async def _openapi_request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        access_token: str = "",
    ) -> dict[str, Any]:
        use_app_token = not access_token
        token = access_token or await self.get_openapi_access_token()
        resp = await self._client().request(
            method,
            f"{DINGTALK_OPENAPI_BASE}{path}",
            json=json_body,
            headers={"x-acs-dingtalk-access-token": token},
        )
        if resp.status_code == 401 and use_app_token:
            token = await self.get_openapi_access_token(force_refresh=True)
            resp = await self._client().request(
                method,
                f"{DINGTALK_OPENAPI_BASE}{path}",
                json=json_body,
                headers={"x-acs-dingtalk-access-token": token},
            )
        payload = resp.json() if resp.content else {}
        if resp.status_code >= 400:
            raise DingTalkApiError(
                str(payload.get("code") or resp.status_code),
                str(payload.get("message") or "openapi_error"),
                path,
            )
        return dict(payload) if isinstance(payload, dict) else {}

    async def _try_get_user_detail(self, userid: str) -> dict[str, Any]:
        if not userid:
            return {}
        try:
            res = await self._oapi_post("/topapi/v2/user/get", {"userid": userid, "language": "zh_CN"})
            return dict(res.get("result") or {})
        except Exception:
            return {}

    async def _try_userid_by_unionid(self, union_id: str) -> str:
        if not union_id:
            return ""
        try:
            res = await self._oapi_post("/topapi/user/getbyunionid", {"unionid": union_id})
            result = res.get("result") if isinstance(res.get("result"), dict) else {}
            return str(result.get("userid") or "").strip()
        except Exception:
            return ""

    async def exchange_code_for_principal(
        self,
        code: str,
        *,
        is_oauth_flow: bool | None = None,
    ) -> ExternalPrincipal:
        userid = ""
        union_id = ""
        open_id = ""
        fallback_name = ""
        fallback_mobile = ""
        fallback_email = ""
        fallback_avatar = ""

        if is_oauth_flow is False:
            # DingTalk Workbench JSAPI short auth code -> topapi/v2/user/getuserinfo directly
            # Never pass a JSAPI code to /v1.0/oauth2/userAccessToken first, which may invalidate it.
            info_res = await self._oapi_post("/topapi/v2/user/getuserinfo", {"code": code})
            result = info_res.get("result") if isinstance(info_res.get("result"), dict) else {}
            userid = str(result.get("userid") or "").strip()
            union_id = str(result.get("unionid") or "").strip()
            fallback_name = str(result.get("name") or "").strip()
        else:
            # Browser OAuth2 authCode -> userAccessToken -> /v1.0/contact/users/me
            resp = await self._client().post(
                f"{DINGTALK_OPENAPI_BASE}/v1.0/oauth2/userAccessToken",
                json={
                    "clientId": self.client_id,
                    "clientSecret": self.client_secret,
                    "code": code,
                    "grantType": "authorization_code",
                },
            )
            token_payload = resp.json() if resp.content else {}
            user_token = str(token_payload.get("accessToken") or "")
            if user_token:
                me = await self._openapi_request("GET", "/v1.0/contact/users/me", access_token=user_token)
                union_id = str(me.get("unionId") or "").strip()
                open_id = str(me.get("openId") or "").strip()
                fallback_name = str(me.get("nick") or "").strip()
                fallback_mobile = str(me.get("mobile") or "").strip()
                fallback_email = str(me.get("email") or "").strip()
                fallback_avatar = str(me.get("avatarUrl") or "").strip()
                userid = await self._try_userid_by_unionid(union_id)
            elif is_oauth_flow is True:
                raise DingTalkApiError(
                    str(token_payload.get("code") or resp.status_code),
                    str(token_payload.get("message") or resp.text[:200] or "oauth2_token_exchange_failed"),
                    "/v1.0/oauth2/userAccessToken",
                )
            else:
                info_res = await self._oapi_post("/topapi/v2/user/getuserinfo", {"code": code})
                result = info_res.get("result") if isinstance(info_res.get("result"), dict) else {}
                userid = str(result.get("userid") or "").strip()
                union_id = str(result.get("unionid") or "").strip()
                fallback_name = str(result.get("name") or "").strip()

        detail = await self._try_get_user_detail(userid) if userid else {}
        provider_uid = userid or union_id or open_id
        if not provider_uid:
            raise DingTalkApiError("missing_user", "Unable to resolve DingTalk user identity", "exchange_code")

        dept_ids = tuple(
            "0" if str(d).strip() == "1" else str(d).strip()
            for d in list(detail.get("dept_id_list") or [])
            if str(d).strip()
        )
        return ExternalPrincipal(
            provider="dingtalk",
            provider_user_id=provider_uid,
            name=str(detail.get("name") or fallback_name or provider_uid).strip(),
            external_user_id=userid,
            open_id=open_id or userid,
            union_id=str(detail.get("unionid") or union_id).strip(),
            employee_no=str(detail.get("job_number") or "").strip(),
            mobile=str(detail.get("mobile") or fallback_mobile).strip(),
            email=str(detail.get("org_email") or detail.get("email") or fallback_email).strip(),
            avatar=str(detail.get("avatar") or fallback_avatar).strip(),
            tenant_key=self.corp_id,
            department_external_ids=dept_ids,
            raw_claims=detail,
        )

    async def resolve_sender_principal(
        self,
        *,
        staff_id: str,
        sender_id: str = "",
        sender_nick: str = "",
        corp_id: str = "",
    ) -> ExternalPrincipal:
        detail = await self._try_get_user_detail(staff_id) if staff_id else {}
        provider_uid = staff_id or sender_id
        dept_ids = tuple(
            "0" if str(d).strip() == "1" else str(d).strip()
            for d in list(detail.get("dept_id_list") or [])
            if str(d).strip()
        )
        return ExternalPrincipal(
            provider="dingtalk",
            provider_user_id=provider_uid,
            name=str(detail.get("name") or sender_nick or provider_uid).strip(),
            external_user_id=staff_id,
            open_id=sender_id or staff_id,
            union_id=str(detail.get("unionid") or "").strip(),
            employee_no=str(detail.get("job_number") or "").strip(),
            mobile=str(detail.get("mobile") or "").strip(),
            email=str(detail.get("org_email") or detail.get("email") or "").strip(),
            avatar=str(detail.get("avatar") or "").strip(),
            tenant_key=corp_id or self.corp_id,
            department_external_ids=dept_ids,
            raw_claims=detail,
        )

    async def negotiate_stream_endpoint(self) -> str:
        resp = await self._client().post(
            f"{DINGTALK_OPENAPI_BASE}/v1.0/gateway/connections/open",
            json={
                "clientId": self.client_id,
                "clientSecret": self.client_secret,
                "subscriptions": [
                    {"type": "EVENT", "topic": "*"},
                    {"type": "CALLBACK", "topic": "/v1.0/im/bot/messages/get"},
                ],
                "ua": "movo-dingtalk-stream/1.0",
            },
        )
        resp.raise_for_status()
        payload = resp.json()
        endpoint = str(payload.get("endpoint") or "").strip()
        ticket = str(payload.get("ticket") or "").strip()
        if not endpoint or not ticket:
            raise DingTalkApiError("empty_stream_ticket", str(payload), "/v1.0/gateway/connections/open")
        return f"{endpoint}?ticket={quote_plus(ticket)}"

    async def create_and_deliver_card(
        self,
        *,
        out_track_id: str,
        conversation_type: str,
        open_conversation_id: str,
        staff_id: str,
        content: str,
    ) -> None:
        if conversation_type == "2":
            space_id = f"dtv1.card//IM_GROUP.{open_conversation_id}"
            deliver_models: dict[str, Any] = {"imGroupOpenDeliverModel": {"robotCode": self.robot_code}}
            space_models: dict[str, Any] = {"imGroupOpenSpaceModel": {"supportForward": True}}
        else:
            space_id = f"dtv1.card//IM_ROBOT.{staff_id}"
            deliver_models = {"imRobotOpenDeliverModel": {"spaceType": "IM_ROBOT"}}
            space_models = {"imRobotOpenSpaceModel": {"supportForward": True}}

        body: dict[str, Any] = {
            "cardTemplateId": self.card_template_id,
            "outTrackId": out_track_id,
            "cardData": {"cardParamMap": {"content": content}},
            "openSpaceId": space_id,
            **deliver_models,
            **space_models,
        }
        await self._openapi_request("POST", "/v1.0/card/instances/createAndDeliver", json_body=body)

    async def stream_card_content(
        self,
        *,
        out_track_id: str,
        content: str,
        is_finalize: bool = False,
        key: str = "content",
    ) -> None:
        await self._openapi_request(
            "PUT",
            "/v1.0/card/streaming",
            json_body={
                "outTrackId": out_track_id,
                "guid": uuid.uuid4().hex,
                "key": key,
                "content": content,
                "isFull": True,
                "isFinalize": is_finalize,
                "isError": False,
            },
        )

    async def reply_via_session_webhook(self, session_webhook: str, title: str, markdown_text: str) -> None:
        resp = await self._client().post(
            session_webhook,
            json={"msgtype": "markdown", "markdown": {"title": title[:60] or "MOVO", "text": markdown_text}},
        )
        if resp.status_code >= 400:
            raise DingTalkApiError(resp.status_code, resp.text[:200], "sessionWebhook")

    async def send_robot_markdown(
        self,
        *,
        conversation_type: str,
        open_conversation_id: str,
        staff_id: str,
        title: str,
        markdown_text: str,
    ) -> None:
        msg_param = json.dumps({"title": title[:60] or "MOVO", "text": markdown_text}, ensure_ascii=False)
        if conversation_type == "2":
            await self._openapi_request(
                "POST",
                "/v1.0/robot/groupMessages/send",
                json_body={
                    "robotCode": self.robot_code,
                    "openConversationId": open_conversation_id,
                    "msgKey": "sampleMarkdown",
                    "msgParam": msg_param,
                },
            )
        else:
            await self._openapi_request(
                "POST",
                "/v1.0/robot/oToMessages/batchSend",
                json_body={
                    "robotCode": self.robot_code,
                    "userIds": [staff_id],
                    "msgKey": "sampleMarkdown",
                    "msgParam": msg_param,
                },
            )

    async def upload_media_file(self, file_name: str, content: bytes) -> str:
        token = await self.get_oapi_access_token()
        resp = await self._client().post(
            f"{DINGTALK_OAPI_BASE}/media/upload",
            params={"access_token": token, "type": "file"},
            files={"media": (file_name, content, "application/octet-stream")},
        )
        payload = resp.json()
        if int(payload.get("errcode", 0)) != 0:
            raise DingTalkApiError(
                int(payload.get("errcode", -1)),
                str(payload.get("errmsg") or "media_upload_failed"),
                "/media/upload",
            )
        return str(payload.get("media_id") or "")

    async def send_robot_file(
        self,
        *,
        conversation_type: str,
        open_conversation_id: str,
        staff_id: str,
        media_id: str,
        file_name: str,
    ) -> None:
        ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else "file"
        msg_param = json.dumps({"mediaId": media_id, "fileName": file_name, "fileType": ext}, ensure_ascii=False)
        if conversation_type == "2":
            await self._openapi_request(
                "POST",
                "/v1.0/robot/groupMessages/send",
                json_body={
                    "robotCode": self.robot_code,
                    "openConversationId": open_conversation_id,
                    "msgKey": "sampleFile",
                    "msgParam": msg_param,
                },
            )
        else:
            await self._openapi_request(
                "POST",
                "/v1.0/robot/oToMessages/batchSend",
                json_body={
                    "robotCode": self.robot_code,
                    "userIds": [staff_id],
                    "msgKey": "sampleFile",
                    "msgParam": msg_param,
                },
            )
