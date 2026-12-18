from __future__ import annotations

import asyncio
import hmac
import hashlib
import base64
import json
from datetime import datetime
from typing import Any

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse

from .dingtalk.api_client import DingTalkRuntimeClient
from .dingtalk.bot_handler import DingTalkBotHandler
from .dingtalk.crypto import DingTalkCallbackCrypto
from .store import decrypt_connector_secrets, get_enabled_connector, update_bot_runtime_status
from .wecom.api_client import WeComRuntimeClient
from .wecom.bot_handler import WeComBotHandler
from .wecom.crypto import WeComMsgCrypt, parse_wecom_xml

_BG_WEBHOOK_TASKS: set[asyncio.Task[None]] = set()


def _spawn_bg(coro: Any) -> None:
    task = asyncio.create_task(coro)
    _BG_WEBHOOK_TASKS.add(task)
    task.add_done_callback(_BG_WEBHOOK_TASKS.discard)


async def handle_dingtalk_webhook(connector_id: str, request: Request) -> JSONResponse:
    connector = await get_enabled_connector(connector_id)
    if connector is None or str(connector.get("provider") or "") != "dingtalk":
        raise HTTPException(status_code=404, detail="Connector not found")

    cfg = dict(connector.get("config") or {})
    secrets = decrypt_connector_secrets(connector)
    client_id = str(cfg.get("client_id") or "").strip()
    client_secret = str(secrets.get("client_secret") or "").strip()
    corp_id = str(cfg.get("corp_id") or "").strip()
    token = str(secrets.get("verification_token") or "").strip()
    aes_key = str(secrets.get("encrypt_key") or "").strip()

    raw_body = await request.body()
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload") from exc

    qs = request.query_params
    signature = str(qs.get("signature") or qs.get("msg_signature") or "").strip()
    timestamp = str(qs.get("timestamp") or request.headers.get("timestamp") or "").strip()
    nonce = str(qs.get("nonce") or "").strip()

    crypto: DingTalkCallbackCrypto | None = None
    if "encrypt" in payload:
        if not token or not aes_key:
            raise HTTPException(status_code=400, detail="Missing DingTalk webhook encryption configuration")
        for candidate_owner in [k for k in (client_id, corp_id, "") if k is not None]:
            try:
                c = DingTalkCallbackCrypto(token=token, aes_key=aes_key, owner_key=candidate_owner)
                decrypted = c.verify_and_decrypt(signature, timestamp, nonce, str(payload["encrypt"]))
                payload = json.loads(decrypted)
                crypto = c
                break
            except Exception:
                continue
        if crypto is None:
            raise HTTPException(status_code=403, detail="DingTalk payload verification failed")
    else:
        header_sign = str(request.headers.get("sign") or "").strip()
        header_ts = str(request.headers.get("timestamp") or "").strip()
        if header_sign and header_ts and client_secret:
            string_to_sign = f"{header_ts}\n{client_secret}".encode("utf-8")
            expected = base64.b64encode(
                hmac.new(client_secret.encode("utf-8"), string_to_sign, hashlib.sha256).digest()
            ).decode("ascii")
            if not hmac.compare_digest(expected, header_sign):
                raise HTTPException(status_code=403, detail="DingTalk outgoing robot signature mismatch")

    if payload.get("EventType") == "check_url":
        if crypto is not None:
            return JSONResponse(crypto.encrypt_response("success", timestamp=timestamp, nonce=nonce))
        return JSONResponse({"msg": "success"})

    bot_cfg = dict(connector.get("bot") or {})
    if bool(bot_cfg.get("enabled", False)) and client_id and client_secret:
        await update_bot_runtime_status(connector_id, state="webhook_active", last_event_at=datetime.utcnow())
        client = DingTalkRuntimeClient(
            client_id=client_id,
            client_secret=client_secret,
            corp_id=corp_id,
            robot_code=str(cfg.get("robot_code") or "").strip(),
            card_template_id=str(cfg.get("card_template_id") or "").strip(),
        )
        handler = DingTalkBotHandler(connector, client)
        _spawn_bg(handler.handle_event(payload))

    if crypto is not None:
        return JSONResponse(crypto.encrypt_response("success", timestamp=timestamp, nonce=nonce))
    return JSONResponse({"code": 0})


def _build_wecom_crypt(connector: dict[str, Any], secrets: dict[str, str]) -> WeComMsgCrypt:
    cfg = dict(connector.get("config") or {})
    token = str(secrets.get("verification_token") or "").strip()
    aes_key = str(secrets.get("encrypt_key") or "").strip()
    if not token or not aes_key:
        raise HTTPException(status_code=400, detail="Missing WeCom webhook token or EncodingAESKey")
    corp_id = str(cfg.get("corp_id") or "").strip()
    aibot_id = str(cfg.get("aibot_id") or "").strip()
    return WeComMsgCrypt(
        token=token,
        encoding_aes_key=aes_key,
        allowed_receive_ids=tuple(x for x in (corp_id, aibot_id) if x),
    )


async def handle_wecom_webhook_verify(connector_id: str, request: Request) -> PlainTextResponse:
    connector = await get_enabled_connector(connector_id)
    if connector is None or str(connector.get("provider") or "") != "wecom":
        raise HTTPException(status_code=404, detail="Connector not found")
    secrets = decrypt_connector_secrets(connector)
    crypt = _build_wecom_crypt(connector, secrets)
    qs = request.query_params
    try:
        plain = crypt.verify_url(
            msg_signature=str(qs.get("msg_signature") or ""),
            timestamp=str(qs.get("timestamp") or ""),
            nonce=str(qs.get("nonce") or ""),
            echostr=str(qs.get("echostr") or ""),
        )
    except Exception as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    return PlainTextResponse(plain)


async def handle_wecom_webhook_event(connector_id: str, request: Request):
    connector = await get_enabled_connector(connector_id)
    if connector is None or str(connector.get("provider") or "") != "wecom":
        raise HTTPException(status_code=404, detail="Connector not found")

    cfg = dict(connector.get("config") or {})
    secrets = decrypt_connector_secrets(connector)
    crypt = _build_wecom_crypt(connector, secrets)
    qs = request.query_params
    msg_sig = str(qs.get("msg_signature") or "")
    ts = str(qs.get("timestamp") or "")
    nonce = str(qs.get("nonce") or "")

    raw_text = (await request.body()).decode("utf-8", errors="replace").strip()
    is_json = raw_text.startswith("{")
    try:
        if is_json:
            outer = json.loads(raw_text)
            decrypted = crypt.decrypt(msg_sig, ts, nonce, str(outer.get("encrypt") or ""))
        else:
            outer_xml = parse_wecom_xml(raw_text)
            decrypted = crypt.decrypt(msg_sig, ts, nonce, str(outer_xml.get("Encrypt") or ""))
    except Exception as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc

    bot_cfg = dict(connector.get("bot") or {})
    if not bool(bot_cfg.get("enabled", False)):
        return PlainTextResponse("success")

    await update_bot_runtime_status(connector_id, state="webhook_active", last_event_at=datetime.utcnow())
    client = WeComRuntimeClient(
        corp_id=str(cfg.get("corp_id") or ""),
        agent_id=str(cfg.get("agent_id") or ""),
        corp_secret=str(secrets.get("corp_secret") or ""),
        contact_secret=str(secrets.get("contact_secret") or ""),
    )
    handler = WeComBotHandler(connector, client)
    if decrypted.lstrip().startswith("{"):
        event_json = json.loads(decrypted)
        _spawn_bg(handler.handle_aibot_event(str(event_json.get("msgid") or ""), event_json, None))
        return PlainTextResponse("")
    xml_fields = parse_wecom_xml(decrypted)
    _spawn_bg(handler.handle_app_webhook_event(xml_fields))
    return PlainTextResponse("success")
