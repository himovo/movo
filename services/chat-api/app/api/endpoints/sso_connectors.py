from __future__ import annotations

import asyncio
import json
import logging
import secrets
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse
from pydantic import BaseModel, Field

from app.api.endpoints.auth import ApiResponse
from app.connectors.feishu.api_client import DEFAULT_FEISHU_DOMAIN, FeishuApiError, FeishuRuntimeClient
from app.connectors.feishu.bot_handler import FeishuBotHandler
from app.connectors.feishu.pbbp2 import decrypt_feishu_webhook_payload
from app.connectors.identity_broker import IdentityResolutionError, mint_sso_session
from app.connectors.locales import sso_error_text
from app.connectors.runtime_registry import (
    invoke_build_authorize_url,
    invoke_exchange_code,
    runtime_connector_registry,
)
from app.connectors.webhook_handlers import (
    handle_dingtalk_webhook,
    handle_wecom_webhook_event,
    handle_wecom_webhook_verify,
)
from app.connectors.store import (
    consume_oauth_state,
    create_oauth_state,
    decrypt_connector_secrets,
    get_enabled_connector,
    list_public_sso_connectors,
    load_tenant_policy,
    resolve_effective_main_id,
    update_bot_runtime_status,
)
from app.core.db import get_db
from app.services.password_recovery import issue_reset_ticket
from datetime import datetime

router = APIRouter(tags=["sso-connectors"])
logger = logging.getLogger(__name__)
_WEBHOOK_TASKS: set[asyncio.Task[None]] = set()


class SsoExchangeRequest(BaseModel):
    code: str = Field(min_length=1, max_length=1024)
    state: str = Field(default="", max_length=256)
    connectorId: str = Field(default="", max_length=64)
    mainId: str = Field(default="", max_length=64)
    sessionId: str = Field(default="", max_length=128)


def _safe_portal_redirect_uri(request: Request, configured_portal_base: str) -> str:
    if configured_portal_base:
        return f"{configured_portal_base.rstrip('/')}/"
    origin = request.headers.get("origin") or request.headers.get("referer") or str(request.base_url)
    parsed = urlparse(origin)
    if parsed.scheme in ("http", "https") and parsed.netloc:
        return f"{parsed.scheme}://{parsed.netloc}/"
    base = urlparse(str(request.base_url))
    return f"{base.scheme}://{base.netloc}/"


def _feishu_client_from_connector(connector: dict[str, Any]) -> FeishuRuntimeClient:
    cfg = dict(connector.get("config") or {})
    secrets = decrypt_connector_secrets(connector)
    app_id = str(cfg.get("app_id") or "").strip()
    app_secret = str(secrets.get("app_secret") or "").strip()
    domain = str(cfg.get("domain") or DEFAULT_FEISHU_DOMAIN).strip()
    if not app_id or not app_secret:
        raise ValueError("Missing Feishu credentials")
    return FeishuRuntimeClient(app_id=app_id, app_secret=app_secret, domain=domain)


@router.get("/auth/sso/providers", response_model=ApiResponse)
async def get_sso_providers(
    mainId: str = Query(default="", max_length=64),
    connectorId: str = Query(default="", max_length=64),
) -> ApiResponse:
    effective_main, items, policy = await list_public_sso_connectors(mainId, connectorId)
    return ApiResponse(
        code=0,
        data={
            "mainId": effective_main,
            "connectors": items,
            "allowPasswordLogin": bool(policy.get("allow_password_login", True)),
            "autoRedirectSso": bool(policy.get("auto_redirect_sso", False)),
            "defaultSsoConnectorId": str(policy.get("default_sso_connector_id") or ""),
        },
    )


@router.get("/auth/sso/{connector_id}/authorize")
async def authorize_sso(
    connector_id: str,
    request: Request,
    sessionId: str = Query(default="", max_length=128),
    redirectPath: str = Query(default="", max_length=256),
    mode: str = Query(default="json", pattern=r"^(json|redirect)$"),
    purpose: str = Query(default="login", pattern=r"^(login|reset)$"),
    accept_language: str | None = Header(default=None),
):
    connector = await get_enabled_connector(connector_id)
    if connector is None:
        return ApiResponse(code=1, message=sso_error_text("sso_connector_not_found", accept_language))
    sso_cfg = dict(connector.get("sso") or {})
    if not bool(sso_cfg.get("enabled", True)):
        return ApiResponse(code=1, message=sso_error_text("sso_disabled", accept_language))

    main_id = str(connector.get("main_id") or "")
    policy = await load_tenant_policy(main_id)
    redirect_uri = _safe_portal_redirect_uri(request, str(policy.get("portal_base_url") or ""))
    safe_path = redirectPath if redirectPath.startswith("/") and not redirectPath.startswith("//") else ""
    code_verifier = secrets.token_urlsafe(48)
    state = await create_oauth_state(
        main_id=main_id,
        connector_id=connector_id,
        redirect_uri=redirect_uri,
        redirect_session_id=sessionId.strip(),
        redirect_path=safe_path,
        code_verifier=code_verifier,
        purpose=purpose,
    )

    provider = str(connector.get("provider") or "")
    sso_adapter = runtime_connector_registry.get_sso(provider)
    if sso_adapter is None:
        return ApiResponse(code=1, message=sso_error_text("sso_connector_not_found", accept_language))
    authorize_url = await invoke_build_authorize_url(
        sso_adapter,
        connector,
        redirect_uri,
        state,
        context={
            "user_agent": request.headers.get("user-agent", ""),
            "code_verifier": code_verifier,
            "portal_base": redirect_uri.rstrip("/"),
        },
    )

    if mode == "redirect":
        return RedirectResponse(url=authorize_url, status_code=302)
    return ApiResponse(code=0, data={"authorizeUrl": authorize_url, "state": state})


@router.post("/auth/sso/exchange", response_model=ApiResponse)
async def exchange_sso_code(
    payload: SsoExchangeRequest,
    request: Request,
    accept_language: str | None = Header(default=None),
) -> ApiResponse:
    db = get_db()
    setup_state = await db["system_bootstrap"].find_one({"_id": "singleton"}, {"completed": 1})
    if not setup_state or not bool(setup_state.get("completed")):
        return ApiResponse(code=1, message=sso_error_text("sso_system_not_bootstrapped", accept_language))

    redirect_session_id = payload.sessionId.strip()
    redirect_path = ""
    connector_id = payload.connectorId.strip()
    main_id = payload.mainId.strip()
    state_doc: dict[str, Any] | None = None

    if payload.state.strip():
        state_doc = await consume_oauth_state(payload.state.strip())
        if state_doc is None or state_doc.get("purpose", "login") not in ("login", "reset"):
            return ApiResponse(code=1, message=sso_error_text("sso_state_invalid", accept_language))
        connector_id = str(state_doc.get("connector_id") or "")
        main_id = str(state_doc.get("main_id") or "")
        redirect_session_id = redirect_session_id or str(state_doc.get("redirect_session_id") or "")
        redirect_path = str(state_doc.get("redirect_path") or "")
    else:
        if not connector_id:
            effective_main = await resolve_effective_main_id(main_id)
            if effective_main:
                first_conn = await db["identity_connectors"].find_one(
                    {
                        "main_id": effective_main,
                        "enabled": True,
                        "sso.enabled": True,
                        "sso.workbench_auto_login": True,
                    }
                )
                if first_conn:
                    connector_id = str(first_conn["_id"])
                    main_id = effective_main

    if not connector_id:
        return ApiResponse(code=1, message=sso_error_text("sso_connector_not_found", accept_language))

    connector = await get_enabled_connector(connector_id, main_id)
    if connector is None:
        return ApiResponse(code=1, message=sso_error_text("sso_connector_not_found", accept_language))
    sso_cfg = dict(connector.get("sso") or {})
    if not bool(sso_cfg.get("enabled", True)):
        return ApiResponse(code=1, message=sso_error_text("sso_disabled", accept_language))
    if not payload.state.strip() and not bool(sso_cfg.get("workbench_auto_login", True)):
        return ApiResponse(code=1, message=sso_error_text("sso_disabled", accept_language))

    provider = str(connector.get("provider") or "")
    sso_adapter = runtime_connector_registry.get_sso(provider)
    if sso_adapter is None:
        return ApiResponse(code=1, message=sso_error_text("sso_connector_not_found", accept_language))
    try:
        principal = await invoke_exchange_code(
            sso_adapter,
            connector,
            payload.code.strip(),
            context={
                "state": payload.state.strip(),
                "redirect_uri": str((state_doc or {}).get("redirect_uri") or ""),
                "code_verifier": str((state_doc or {}).get("code_verifier") or ""),
                "state_doc": state_doc or {},
            },
        )
    except FeishuApiError as exc:
        logger.warning("Feishu SSO code exchange failed: code=%s msg=%s", exc.code, exc.feishu_message)
        return ApiResponse(code=1, message=sso_error_text("sso_code_exchange_failed", accept_language))
    except Exception as exc:
        logger.warning("SSO code exchange unexpected error: %s", exc)
        return ApiResponse(code=1, message=sso_error_text("sso_code_exchange_failed", accept_language))

    if state_doc and state_doc.get("purpose") == "reset":
        recovery = await issue_reset_ticket(db, connector, principal)
        return ApiResponse(code=0, data={"passwordRecovery": recovery})

    try:
        session_payload = await mint_sso_session(
            connector,
            principal,
            request=request,
            accept_language=accept_language,
        )
    except IdentityResolutionError as exc:
        msg = exc.args[0] if exc.code == "sso_login_denied" else sso_error_text(exc.code, accept_language)
        return ApiResponse(code=1, message=str(msg))

    return ApiResponse(
        code=0,
        data={
            **session_payload,
            "redirectSessionId": redirect_session_id,
            "redirectPath": redirect_path,
        },
    )


@router.post("/connectors/webhooks/feishu/{connector_id}")
async def feishu_webhook_callback(connector_id: str, request: Request) -> JSONResponse:
    connector = await get_enabled_connector(connector_id)
    if connector is None or str(connector.get("provider") or "") != "feishu":
        raise HTTPException(status_code=404, detail="Connector not found")

    raw_body = await request.body()
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload") from exc

    secrets = decrypt_connector_secrets(connector)
    encrypt_key = str(secrets.get("encrypt_key") or "").strip()
    if "encrypt" in payload:
        if not encrypt_key:
            raise HTTPException(status_code=400, detail="Missing encrypt key configuration")
        try:
            decrypted = decrypt_feishu_webhook_payload(str(payload["encrypt"]), encrypt_key)
            payload = json.loads(decrypted)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Payload decryption failed") from exc

    expected_token = str(secrets.get("verification_token") or "").strip()
    if expected_token:
        header = payload.get("header") if isinstance(payload.get("header"), dict) else {}
        actual_token = str(header.get("token") or payload.get("token") or "")
        if actual_token != expected_token:
            raise HTTPException(status_code=403, detail="Invalid verification token")

    if payload.get("type") == "url_verification":
        return JSONResponse({"challenge": str(payload.get("challenge") or "")})

    bot_cfg = dict(connector.get("bot") or {})
    if not bool(bot_cfg.get("enabled", False)):
        return JSONResponse({"code": 0})

    await update_bot_runtime_status(connector_id, state="webhook_active", last_event_at=datetime.utcnow())
    client = _feishu_client_from_connector(connector)
    handler = FeishuBotHandler(connector, client)
    task = asyncio.create_task(handler.handle_event(payload))
    _WEBHOOK_TASKS.add(task)
    task.add_done_callback(_WEBHOOK_TASKS.discard)
    return JSONResponse({"code": 0})


@router.post("/connectors/webhooks/dingtalk/{connector_id}")
async def dingtalk_webhook_callback(connector_id: str, request: Request) -> JSONResponse:
    return await handle_dingtalk_webhook(connector_id, request)


@router.get("/connectors/webhooks/wecom/{connector_id}")
async def wecom_webhook_verify(connector_id: str, request: Request) -> PlainTextResponse:
    return await handle_wecom_webhook_verify(connector_id, request)


@router.post("/connectors/webhooks/wecom/{connector_id}")
async def wecom_webhook_callback(connector_id: str, request: Request):
    return await handle_wecom_webhook_event(connector_id, request)
