from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta
from typing import Any

from pymongo import ReturnDocument
from pymongo.errors import OperationFailure

from app.core.config import get_settings
from app.core.db import get_db
from app.core.tenant import DEFAULT_MAIN_ID, resolve_main_id
from .models import (
    BOT_CONVERSATION_COLLECTION,
    BOT_LEASE_COLLECTION,
    CONNECTOR_COLLECTION,
    DEFAULT_MERGE_ORDER,
    EVENT_DEDUP_COLLECTION,
    OAUTH_STATE_COLLECTION,
    POLICY_COLLECTION,
    USER_IDENTITY_COLLECTION,
)


def utcnow() -> datetime:
    return datetime.utcnow()


async def ensure_runtime_connector_indexes() -> None:
    db = get_db()
    try:
        await db[OAUTH_STATE_COLLECTION].create_index([("state", 1)], unique=True, name="oauth_state_unique")
        await db[OAUTH_STATE_COLLECTION].create_index(
            [("expires_at", 1)], expireAfterSeconds=0, name="oauth_state_ttl"
        )
        await db[BOT_CONVERSATION_COLLECTION].create_index(
            [("main_id", 1), ("connector_id", 1), ("scope_key", 1)],
            unique=True,
            name="bot_conversation_scope_unique",
        )
        await db[EVENT_DEDUP_COLLECTION].create_index(
            [("connector_id", 1), ("event_key", 1)],
            unique=True,
            name="connector_event_dedup_unique",
        )
        await db[EVENT_DEDUP_COLLECTION].create_index(
            [("expires_at", 1)], expireAfterSeconds=0, name="connector_event_dedup_ttl"
        )
        await db[BOT_LEASE_COLLECTION].create_index(
            [("expires_at", 1)], expireAfterSeconds=0, name="connector_bot_lease_ttl"
        )
        await db[USER_IDENTITY_COLLECTION].create_index(
            [("main_id", 1), ("connector_id", 1), ("provider", 1), ("provider_user_id", 1)],
            unique=True,
            name="identity_connector_provider_user_unique",
        )
    except OperationFailure:
        return


def _decrypt_stored_secret(value: str) -> str:
    if not value:
        return ""
    raw_secret = (
        os.getenv("MODEL_CONFIG_SECRET")
        or str(get_settings().ASKAI_ADMIN_JWT_SECRET or "")
        or os.getenv("ASKAI_ADMIN_JWT_SECRET")
        or ""
    )
    if not raw_secret:
        raise ValueError("Missing secret key for connector decryption")
    key = hashlib.sha256(raw_secret.encode("utf-8")).digest()
    packed = base64.urlsafe_b64decode(value.encode("ascii"))
    nonce, mac, cipher = packed[:16], packed[16:48], packed[48:]
    expected = hmac.new(key, nonce + cipher, hashlib.sha256).digest()
    if not hmac.compare_digest(mac, expected):
        raise ValueError("Connector secret MAC mismatch")
    out = bytearray()
    counter = 0
    while len(out) < len(cipher):
        out.extend(hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest())
        counter += 1
    return bytes(left ^ right for left, right in zip(cipher, out[: len(cipher)])).decode("utf-8")


def decrypt_connector_secrets(doc: dict[str, Any]) -> dict[str, str]:
    raw = doc.get("secrets_encrypted")
    if not isinstance(raw, dict):
        return {}
    result: dict[str, str] = {}
    for key, value in raw.items():
        if value:
            try:
                result[str(key)] = _decrypt_stored_secret(str(value))
            except Exception:
                result[str(key)] = ""
    return result


async def resolve_effective_main_id(requested_main_id: str = "", connector_id: str = "") -> str:
    db = get_db()
    if connector_id:
        conn = await db[CONNECTOR_COLLECTION].find_one({"_id": connector_id}, {"main_id": 1})
        if conn and conn.get("main_id"):
            return resolve_main_id(conn["main_id"])
    cleaned = str(requested_main_id or "").strip()
    if cleaned and cleaned != DEFAULT_MAIN_ID:
        return resolve_main_id(cleaned)
    rows = await db[CONNECTOR_COLLECTION].distinct("main_id", {"enabled": True})
    valid = [resolve_main_id(item) for item in rows if item and resolve_main_id(item) != DEFAULT_MAIN_ID]
    if len(valid) == 1:
        return valid[0]
    orgs = await db["organizations"].find(
        {"main_id": {"$nin": ["", DEFAULT_MAIN_ID]}, "space_type": {"$ne": "personal"}},
        {"main_id": 1},
    ).limit(2).to_list(length=2)
    if len(orgs) == 1:
        return resolve_main_id(orgs[0].get("main_id"))
    return cleaned


async def load_tenant_policy(main_id: str) -> dict[str, Any]:
    doc = await get_db()[POLICY_COLLECTION].find_one({"_id": main_id}) if main_id else None
    portal_base = str((doc or {}).get("portal_base_url") or "").strip()
    if not portal_base:
        portal_base = str(getattr(get_settings(), "USER_PORTAL_BASE_URL", "") or "").strip()
    return {
        "merge_match_order": list((doc or {}).get("merge_match_order") or DEFAULT_MERGE_ORDER),
        "auto_link_on_match": bool((doc or {}).get("auto_link_on_match", True)),
        "allow_password_login": bool((doc or {}).get("allow_password_login", True)),
        "auto_redirect_sso": bool((doc or {}).get("auto_redirect_sso", False)),
        "default_sso_connector_id": str((doc or {}).get("default_sso_connector_id") or ""),
        "portal_base_url": portal_base,
    }


async def get_enabled_connector(connector_id: str, main_id: str = "") -> dict[str, Any] | None:
    query: dict[str, Any] = {"_id": connector_id, "enabled": True}
    if main_id:
        query["main_id"] = main_id
    return await get_db()[CONNECTOR_COLLECTION].find_one(query)


async def list_public_sso_connectors(main_id: str = "", connector_id: str = "") -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    effective_main = await resolve_effective_main_id(main_id, connector_id)
    policy = await load_tenant_policy(effective_main)
    if not effective_main:
        return "", [], policy
    query: dict[str, Any] = {"main_id": effective_main, "enabled": True, "sso.enabled": True}
    rows = await get_db()[CONNECTOR_COLLECTION].find(query).sort("created_at", 1).to_list(length=100)
    items = []
    for row in rows:
        cfg = dict(row.get("config") or {})
        sso = dict(row.get("sso") or {})
        items.append(
            {
                "id": str(row["_id"]),
                "mainId": effective_main,
                "provider": str(row.get("provider") or ""),
                "name": str(row.get("name") or ""),
                "appId": str(cfg.get("app_id") or cfg.get("client_id") or cfg.get("corp_id") or ""),
                "clientId": str(cfg.get("client_id") or cfg.get("app_id") or ""),
                "corpId": str(cfg.get("corp_id") or ""),
                "agentId": str(cfg.get("agent_id") or ""),
                "domain": str(cfg.get("domain") or "https://open.feishu.cn"),
                "loginMode": "credentials" if str(row.get("provider") or "") == "ldap" else "redirect",
                "workbenchAutoLogin": bool(sso.get("workbench_auto_login", True)),
                "showOnLoginPage": bool(sso.get("show_on_login_page", True)),
            }
        )
    return effective_main, items, policy


async def create_oauth_state(
    *,
    main_id: str,
    connector_id: str,
    redirect_uri: str,
    redirect_session_id: str = "",
    redirect_path: str = "",
    code_verifier: str = "",
    purpose: str = "login",
) -> str:
    now = utcnow()
    state = ("reset_" if purpose == "reset" else "") + secrets.token_urlsafe(24)
    await get_db()[OAUTH_STATE_COLLECTION].insert_one(
        {
            "state": state,
            "purpose": purpose,
            "main_id": main_id,
            "connector_id": connector_id,
            "redirect_uri": redirect_uri,
            "redirect_session_id": redirect_session_id,
            "redirect_path": redirect_path,
            "code_verifier": code_verifier,
            "created_at": now,
            "expires_at": now + timedelta(minutes=10),
        }
    )
    return state


async def consume_oauth_state(state: str) -> dict[str, Any] | None:
    if not state:
        return None
    doc = await get_db()[OAUTH_STATE_COLLECTION].find_one_and_delete({"state": state})
    if not doc:
        return None
    expires_at = doc.get("expires_at")
    if isinstance(expires_at, datetime) and expires_at < utcnow():
        return None
    return doc


async def update_bot_runtime_status(connector_id: str, **fields: Any) -> None:
    updates = {f"bot.runtime_status.{key}": value for key, value in fields.items()}
    await get_db()[CONNECTOR_COLLECTION].update_one({"_id": connector_id}, {"$set": updates})


async def claim_event_once(connector_id: str, event_key: str, ttl_seconds: int = 3600) -> bool:
    if not event_key:
        return True
    now = utcnow()
    try:
        res = await get_db()[EVENT_DEDUP_COLLECTION].find_one_and_update(
            {"connector_id": connector_id, "event_key": event_key},
            {
                "$setOnInsert": {
                    "connector_id": connector_id,
                    "event_key": event_key,
                    "created_at": now,
                    "expires_at": now + timedelta(seconds=ttl_seconds),
                }
            },
            upsert=True,
            return_document=ReturnDocument.BEFORE,
        )
        return res is None
    except Exception:
        return False
