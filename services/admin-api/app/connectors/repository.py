from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from pymongo.errors import OperationFailure

from app.api.time_utils import utc_iso
from app.core.db import get_db
from app.repositories.directory_repository import DEPARTMENT_COLLECTION, USER_IDENTITY_COLLECTION
from app.repositories.model_repository import decrypt_secret, encrypt_secret, mask_secret
from .contracts import ConnectorDefinition, ConnectorUpsertPayload, IdentityPolicyPayload

CONNECTOR_COLLECTION = "identity_connectors"
POLICY_COLLECTION = "identity_connector_policies"
SYNC_RUN_COLLECTION = "connector_sync_runs"

DEFAULT_MERGE_ORDER = ["employee_no", "mobile", "email"]


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def ensure_connector_indexes() -> None:
    db = get_db()
    try:
        try:
            await db[USER_IDENTITY_COLLECTION].drop_index("identity_provider_user_unique")
        except Exception:
            pass
        await db[USER_IDENTITY_COLLECTION].update_many(
            {"connector_id": {"$exists": False}},
            {"$set": {"connector_id": ""}},
        )
        await db[USER_IDENTITY_COLLECTION].create_index(
            [("main_id", 1), ("connector_id", 1), ("provider", 1), ("provider_user_id", 1)],
            unique=True,
            name="identity_connector_provider_user_unique",
        )
        await db[USER_IDENTITY_COLLECTION].create_index(
            [("main_id", 1), ("provider", 1), ("union_id", 1)],
            name="identity_provider_union",
        )
        await db[USER_IDENTITY_COLLECTION].create_index(
            [("main_id", 1), ("connector_id", 1)],
            name="identity_main_connector",
        )
        await db[DEPARTMENT_COLLECTION].create_index(
            [("main_id", 1), ("connector_id", 1), ("source_dept_id", 1)],
            name="dept_main_connector_source",
        )
        await db[CONNECTOR_COLLECTION].create_index(
            [("main_id", 1), ("provider", 1)],
            name="connector_main_provider",
        )
        await db[CONNECTOR_COLLECTION].create_index(
            [("main_id", 1), ("enabled", 1)],
            name="connector_main_enabled",
        )
        await db[SYNC_RUN_COLLECTION].create_index(
            [("main_id", 1), ("connector_id", 1), ("started_at", -1)],
            name="connector_sync_runs_recent",
        )
    except OperationFailure:
        return


def decrypt_connector_secrets(doc: dict[str, Any]) -> dict[str, str]:
    raw = doc.get("secrets_encrypted")
    if not isinstance(raw, dict):
        return {}
    decrypted: dict[str, str] = {}
    for key, encrypted in raw.items():
        if encrypted:
            try:
                decrypted[str(key)] = decrypt_secret(str(encrypted))
            except Exception:
                decrypted[str(key)] = ""
    return decrypted


def build_integration_urls(connector_id: str, main_id: str, provider: str, portal_base: str) -> dict[str, str]:
    base = str(portal_base or "").strip().rstrip("/")
    if not base:
        return {
            "workbenchUrl": f"/?sso_connector={connector_id}&tenant={main_id}",
            "oauthRedirectUri": "/",
            "webhookUrl": f"/api/connectors/webhooks/{provider}/{connector_id}",
            "samlAcsUrl": f"/api/auth/sso/saml/{connector_id}/acs",
            "samlMetadataUrl": f"/api/auth/sso/saml/{connector_id}/metadata",
            "scimBaseUrl": f"/api/scim/v2/{connector_id}",
        }
    return {
        "workbenchUrl": f"{base}/?sso_connector={connector_id}&tenant={main_id}",
        "oauthRedirectUri": f"{base}/",
        "webhookUrl": f"{base}/api/connectors/webhooks/{provider}/{connector_id}",
        "samlAcsUrl": f"{base}/api/auth/sso/saml/{connector_id}/acs",
        "samlMetadataUrl": f"{base}/api/auth/sso/saml/{connector_id}/metadata",
        "scimBaseUrl": f"{base}/api/scim/v2/{connector_id}",
    }


def serialize_connector(doc: dict[str, Any], definition: ConnectorDefinition | None, portal_base: str) -> dict[str, Any]:
    connector_id = str(doc.get("_id") or "")
    main_id = str(doc.get("main_id") or "")
    provider = str(doc.get("provider") or "")
    raw_config = dict(doc.get("config") or {})
    secrets_masked = dict(doc.get("secrets_masked") or {})
    secrets_encrypted = dict(doc.get("secrets_encrypted") or {})
    secret_keys = definition.secret_keys() if definition else set(secrets_encrypted.keys())
    secret_state = {
        key: {
            "configured": bool(secrets_encrypted.get(key)),
            "masked": str(secrets_masked.get(key) or ""),
        }
        for key in sorted(secret_keys)
    }
    directory = dict(doc.get("directory") or {})
    bot = dict(doc.get("bot") or {})
    runtime_status = dict(bot.get("runtime_status") or {})
    return {
        "id": connector_id,
        "mainId": main_id,
        "provider": provider,
        "name": str(doc.get("name") or ""),
        "enabled": bool(doc.get("enabled", True)),
        "capabilities": list(definition.capabilities) if definition else [],
        "config": raw_config,
        "secretState": secret_state,
        "sso": {
            "enabled": bool((doc.get("sso") or {}).get("enabled", True)),
            "workbenchAutoLogin": bool((doc.get("sso") or {}).get("workbench_auto_login", True)),
            "showOnLoginPage": bool((doc.get("sso") or {}).get("show_on_login_page", True)),
            "autoProvision": bool((doc.get("sso") or {}).get("auto_provision", True)),
            "syncProfileOnLogin": bool((doc.get("sso") or {}).get("sync_profile_on_login", True)),
            "defaultDepartmentId": str((doc.get("sso") or {}).get("default_department_id") or ""),
            "defaultRoleIds": list((doc.get("sso") or {}).get("default_role_ids") or []),
            "primaryRoleId": str((doc.get("sso") or {}).get("primary_role_id") or ""),
        },
        "directory": {
            "enabled": bool(directory.get("enabled", False)),
            "rootExternalDeptId": str(directory.get("root_external_dept_id") or "0"),
            "syncIntervalMinutes": int(directory.get("sync_interval_minutes") or 0),
            "deactivateMissingUsers": bool(directory.get("deactivate_missing_users", True)),
            "syncDepartmentLeaders": bool(directory.get("sync_department_leaders", True)),
            "defaultRoleIds": list(directory.get("default_role_ids") or []),
            "primaryRoleId": str(directory.get("primary_role_id") or ""),
            "lastSyncAt": utc_iso(directory.get("last_sync_at")),
            "lastSyncStatus": str(directory.get("last_sync_status") or ""),
            "lastSyncSummary": dict(directory.get("last_sync_summary") or {}),
            "lastSyncError": str(directory.get("last_sync_error") or ""),
        },
        "bot": {
            "enabled": bool(bot.get("enabled", False)),
            "transportMode": str(bot.get("transport_mode") or "websocket"),
            "streamingCard": bool(bot.get("streaming_card", True)),
            "openInMovoButton": bool(bot.get("open_in_movo_button", True)),
            "groupReplyMode": str(bot.get("group_reply_mode") or "mention_only"),
            "groupSessionScope": str(bot.get("group_session_scope") or "thread"),
            "knowledgeQaEnabled": bool(bot.get("knowledge_qa_enabled", False)),
            "runtimeStatus": {
                "state": str(runtime_status.get("state") or ("idle" if bot.get("enabled") else "disabled")),
                "connectedAt": utc_iso(runtime_status.get("connected_at")),
                "lastHeartbeatAt": utc_iso(runtime_status.get("last_heartbeat_at")),
                "lastEventAt": utc_iso(runtime_status.get("last_event_at")),
                "lastError": str(runtime_status.get("last_error") or ""),
                "botName": str(runtime_status.get("bot_name") or ""),
            },
        },
        "urls": build_integration_urls(connector_id, main_id, provider, portal_base),
        "createdAt": utc_iso(doc.get("created_at")),
        "updatedAt": utc_iso(doc.get("updated_at")),
    }


def _prepare_config_and_secrets(
    definition: ConnectorDefinition,
    payload: ConnectorUpsertPayload,
    existing: dict[str, Any] | None,
) -> tuple[dict[str, Any], dict[str, str], dict[str, str]]:
    config = definition.defaults()
    if existing and isinstance(existing.get("config"), dict):
        config.update(existing["config"])
    for key in definition.public_keys():
        if key in payload.config:
            value = payload.config[key]
            config[key] = value.strip() if isinstance(value, str) else value

    secrets_encrypted = dict((existing or {}).get("secrets_encrypted") or {})
    secrets_masked = dict((existing or {}).get("secrets_masked") or {})
    for key in definition.secret_keys():
        incoming = str(payload.secrets.get(key) or "").strip()
        if incoming:
            secrets_encrypted[key] = encrypt_secret(incoming)
            secrets_masked[key] = mask_secret(incoming)

    for required_key in definition.required_keys():
        if required_key in definition.secret_keys():
            if not secrets_encrypted.get(required_key):
                raise ValueError(f"Missing required connector secret: {required_key}")
        elif not str(config.get(required_key) or "").strip():
            raise ValueError(f"Missing required connector field: {required_key}")

    return config, secrets_encrypted, secrets_masked


async def list_connectors(main_id: str) -> list[dict[str, Any]]:
    cursor = get_db()[CONNECTOR_COLLECTION].find({"main_id": main_id}).sort("created_at", 1)
    return await cursor.to_list(length=200)


async def get_connector(main_id: str, connector_id: str) -> dict[str, Any] | None:
    return await get_db()[CONNECTOR_COLLECTION].find_one({"_id": connector_id, "main_id": main_id})


async def save_connector(
    main_id: str,
    definition: ConnectorDefinition,
    payload: ConnectorUpsertPayload,
    connector_id: str | None = None,
) -> dict[str, Any]:
    db = get_db()
    now = utcnow()
    existing = await get_connector(main_id, connector_id) if connector_id else None
    if connector_id and existing is None:
        raise LookupError("Connector not found")

    config, secrets_encrypted, secrets_masked = _prepare_config_and_secrets(definition, payload, existing)
    prev_dir = dict((existing or {}).get("directory") or {})
    prev_bot = dict((existing or {}).get("bot") or {})
    supported = set(definition.capabilities)

    doc_fields: dict[str, Any] = {
        "main_id": main_id,
        "provider": definition.provider,
        "name": payload.name.strip(),
        "enabled": bool(payload.enabled),
        "config": config,
        "secrets_encrypted": secrets_encrypted,
        "secrets_masked": secrets_masked,
        "sso": {
            "enabled": bool(payload.sso.enabled) and ("sso" in supported),
            "workbench_auto_login": bool(payload.sso.workbenchAutoLogin),
            "show_on_login_page": bool(payload.sso.showOnLoginPage),
            "auto_provision": bool(payload.sso.autoProvision),
            "sync_profile_on_login": bool(payload.sso.syncProfileOnLogin),
            "default_department_id": payload.sso.defaultDepartmentId.strip(),
            "default_role_ids": list(dict.fromkeys(payload.sso.defaultRoleIds)),
            "primary_role_id": payload.sso.primaryRoleId.strip(),
        },
        "directory": {
            "enabled": bool(payload.directory.enabled) and ("directory" in supported),
            "root_external_dept_id": payload.directory.rootExternalDeptId.strip() or "0",
            "sync_interval_minutes": int(payload.directory.syncIntervalMinutes),
            "deactivate_missing_users": bool(payload.directory.deactivateMissingUsers),
            "sync_department_leaders": bool(payload.directory.syncDepartmentLeaders),
            "default_role_ids": list(dict.fromkeys(payload.directory.defaultRoleIds)),
            "primary_role_id": payload.directory.primaryRoleId.strip(),
            "last_sync_at": prev_dir.get("last_sync_at"),
            "last_sync_status": prev_dir.get("last_sync_status", ""),
            "last_sync_summary": prev_dir.get("last_sync_summary", {}),
            "last_sync_error": prev_dir.get("last_sync_error", ""),
        },
        "bot": {
            "enabled": bool(payload.bot.enabled) and ("bot" in supported),
            "transport_mode": payload.bot.transportMode,
            "streaming_card": bool(payload.bot.streamingCard),
            "open_in_movo_button": bool(payload.bot.openInMovoButton),
            "group_reply_mode": payload.bot.groupReplyMode,
            "group_session_scope": payload.bot.groupSessionScope,
            "knowledge_qa_enabled": bool(payload.bot.knowledgeQaEnabled),
            "runtime_status": prev_bot.get("runtime_status", {}),
        },
        "updated_at": now,
    }
    if existing is None:
        new_id = f"conn_{uuid.uuid4().hex[:16]}"
        full_doc = {"_id": new_id, **doc_fields, "created_at": now}
        await db[CONNECTOR_COLLECTION].insert_one(full_doc)
        return full_doc

    await db[CONNECTOR_COLLECTION].update_one({"_id": connector_id, "main_id": main_id}, {"$set": doc_fields})
    return {**existing, **doc_fields}


async def delete_connector(main_id: str, connector_id: str) -> bool:
    db = get_db()
    result = await db[CONNECTOR_COLLECTION].delete_one({"_id": connector_id, "main_id": main_id})
    if result.deleted_count:
        await db[USER_IDENTITY_COLLECTION].delete_many({"main_id": main_id, "connector_id": connector_id})
        return True
    return False


async def get_identity_policy(main_id: str) -> dict[str, Any]:
    doc = await get_db()[POLICY_COLLECTION].find_one({"_id": main_id})
    if not doc:
        return {
            "mainId": main_id,
            "mergeMatchOrder": list(DEFAULT_MERGE_ORDER),
            "autoLinkOnMatch": True,
            "allowPasswordLogin": True,
            "autoRedirectSso": False,
            "defaultSsoConnectorId": "",
            "portalBaseUrl": "",
            "updatedAt": "",
        }
    return {
        "mainId": main_id,
        "mergeMatchOrder": list(doc.get("merge_match_order") or DEFAULT_MERGE_ORDER),
        "autoLinkOnMatch": bool(doc.get("auto_link_on_match", True)),
        "allowPasswordLogin": bool(doc.get("allow_password_login", True)),
        "autoRedirectSso": bool(doc.get("auto_redirect_sso", False)),
        "defaultSsoConnectorId": str(doc.get("default_sso_connector_id") or ""),
        "portalBaseUrl": str(doc.get("portal_base_url") or ""),
        "updatedAt": utc_iso(doc.get("updated_at")),
    }


async def save_identity_policy(main_id: str, payload: IdentityPolicyPayload) -> dict[str, Any]:
    now = utcnow()
    order = list(dict.fromkeys(payload.mergeMatchOrder))
    fields = {
        "main_id": main_id,
        "merge_match_order": order,
        "auto_link_on_match": bool(payload.autoLinkOnMatch),
        "allow_password_login": bool(payload.allowPasswordLogin),
        "auto_redirect_sso": bool(payload.autoRedirectSso),
        "default_sso_connector_id": payload.defaultSsoConnectorId.strip(),
        "portal_base_url": payload.portalBaseUrl.strip().rstrip("/"),
        "updated_at": now,
    }
    await get_db()[POLICY_COLLECTION].update_one({"_id": main_id}, {"$set": fields}, upsert=True)
    return await get_identity_policy(main_id)
