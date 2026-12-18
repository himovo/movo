from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.api.deps import get_current_admin_user
from app.api.time_utils import utc_iso
from app.connectors import providers as _builtin_providers  # noqa: F401
from app.connectors.contracts import (
    ConnectorTestPayload,
    ConnectorUpsertPayload,
    IdentityPolicyPayload,
)
from app.connectors.registry import connector_registry
from app.connectors.repository import (
    SYNC_RUN_COLLECTION,
    decrypt_connector_secrets,
    delete_connector,
    get_connector,
    get_identity_policy,
    list_connectors,
    save_connector,
    save_identity_policy,
    serialize_connector,
)
from app.connectors.sync_engine import run_directory_sync
from app.core.config import settings
from app.core.db import get_db
from app.repositories.directory_repository import AUDIT_LOG_COLLECTION, utcnow
from app.services.invite_links import request_portal_origin, resolve_portal_base

router = APIRouter()


def _main_id(current_user: dict[str, Any]) -> str:
    return str(current_user.get("main_id", "default"))


async def _portal_base(request: Request, main_id: str) -> str:
    policy = await get_identity_policy(main_id)
    explicit = str(policy.get("portalBaseUrl") or "").strip().rstrip("/")
    if explicit:
        return explicit
    return resolve_portal_base(
        settings.user_portal_base_url,
        settings.public_base_url,
        request_portal_origin(request),
        str(request.base_url),
    )


async def _audit(
    main_id: str,
    operator: str,
    action: str,
    target_id: str,
    payload: dict[str, Any],
) -> None:
    await get_db()[AUDIT_LOG_COLLECTION].insert_one(
        {
            "main_id": main_id,
            "operator": operator,
            "action": action,
            "target_type": "identity_connector",
            "target_id": target_id,
            "payload": payload,
            "created_at": utcnow(),
        }
    )


@router.get("/catalog")
async def get_connector_catalog(
    _current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> list[dict[str, Any]]:
    return [item.to_dict() for item in connector_registry.list_definitions()]


@router.get("/policy")
async def read_identity_policy(
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    return await get_identity_policy(_main_id(current_user))


@router.put("/policy")
async def update_identity_policy(
    payload: IdentityPolicyPayload,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    main_id = _main_id(current_user)
    updated = await save_identity_policy(main_id, payload)
    await _audit(
        main_id,
        str(current_user.get("username") or ""),
        "update_policy",
        main_id,
        payload.model_dump(),
    )
    return updated


@router.get("")
async def list_tenant_connectors(
    request: Request,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> list[dict[str, Any]]:
    main_id = _main_id(current_user)
    portal = await _portal_base(request, main_id)
    rows = await list_connectors(main_id)
    result: list[dict[str, Any]] = []
    for row in rows:
        adapter = connector_registry.get(str(row.get("provider") or ""))
        definition = adapter.definition if adapter else None
        result.append(serialize_connector(row, definition, portal))
    return result


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_tenant_connector(
    payload: ConnectorUpsertPayload,
    request: Request,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    main_id = _main_id(current_user)
    adapter = connector_registry.get(payload.provider)
    if adapter is None:
        raise HTTPException(status_code=400, detail="connector_provider_unsupported")
    try:
        doc = await save_connector(main_id, adapter.definition, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await _audit(
        main_id,
        str(current_user.get("username") or ""),
        "create",
        str(doc["_id"]),
        {"provider": payload.provider, "name": payload.name},
    )
    portal = await _portal_base(request, main_id)
    return serialize_connector(doc, adapter.definition, portal)


@router.put("/{connector_id}")
async def update_tenant_connector(
    connector_id: str,
    payload: ConnectorUpsertPayload,
    request: Request,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    main_id = _main_id(current_user)
    adapter = connector_registry.get(payload.provider)
    if adapter is None:
        raise HTTPException(status_code=400, detail="connector_provider_unsupported")
    try:
        doc = await save_connector(main_id, adapter.definition, payload, connector_id=connector_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="connector_not_found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await _audit(
        main_id,
        str(current_user.get("username") or ""),
        "update",
        connector_id,
        {"provider": payload.provider, "name": payload.name, "enabled": payload.enabled},
    )
    portal = await _portal_base(request, main_id)
    return serialize_connector(doc, adapter.definition, portal)


@router.delete("/{connector_id}")
async def remove_tenant_connector(
    connector_id: str,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, bool]:
    main_id = _main_id(current_user)
    deleted = await delete_connector(main_id, connector_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="connector_not_found")
    await _audit(main_id, str(current_user.get("username") or ""), "delete", connector_id, {})
    return {"success": True}


@router.post("/test")
async def test_draft_connector(
    payload: ConnectorTestPayload,
    _current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    adapter = connector_registry.get(payload.provider)
    if adapter is None:
        raise HTTPException(status_code=400, detail="connector_provider_unsupported")
    outcome = await adapter.test_connection(payload.config, payload.secrets)
    return {"ok": outcome.ok, "summaryCode": outcome.summary_code, "details": outcome.details}


@router.post("/{connector_id}/test")
async def test_saved_connector(
    connector_id: str,
    payload: ConnectorTestPayload | None = None,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    main_id = _main_id(current_user)
    doc = await get_connector(main_id, connector_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="connector_not_found")
    adapter = connector_registry.get(str(doc.get("provider") or ""))
    if adapter is None:
        raise HTTPException(status_code=400, detail="connector_provider_unsupported")
    merged_config = {**dict(doc.get("config") or {}), **(payload.config if payload else {})}
    merged_secrets = decrypt_connector_secrets(doc)
    if payload:
        for k, v in payload.secrets.items():
            if str(v or "").strip():
                merged_secrets[k] = str(v).strip()
    outcome = await adapter.test_connection(merged_config, merged_secrets)
    return {"ok": outcome.ok, "summaryCode": outcome.summary_code, "details": outcome.details}


@router.post("/{connector_id}/sync")
async def trigger_connector_sync(
    connector_id: str,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    main_id = _main_id(current_user)
    operator = str(current_user.get("username") or "")
    try:
        run_doc = await run_directory_sync(main_id, connector_id, trigger="manual", operator=operator)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="connector_not_found") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    await _audit(main_id, operator, "sync", connector_id, dict(run_doc.get("stats") or {}))
    return {
        "id": str(run_doc["_id"]),
        "status": run_doc["status"],
        "stats": run_doc["stats"],
        "startedAt": utc_iso(run_doc.get("started_at")),
        "finishedAt": utc_iso(run_doc.get("finished_at")),
    }


@router.get("/{connector_id}/sync-runs")
async def list_connector_sync_runs(
    connector_id: str,
    limit: int = Query(default=20, ge=1, le=100),
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> list[dict[str, Any]]:
    main_id = _main_id(current_user)
    rows = (
        await get_db()[SYNC_RUN_COLLECTION]
        .find({"main_id": main_id, "connector_id": connector_id})
        .sort("started_at", -1)
        .limit(limit)
        .to_list(length=limit)
    )
    return [
        {
            "id": str(row["_id"]),
            "trigger": str(row.get("trigger") or "manual"),
            "operator": str(row.get("operator") or ""),
            "status": str(row.get("status") or ""),
            "error": str(row.get("error") or ""),
            "stats": dict(row.get("stats") or {}),
            "startedAt": utc_iso(row.get("started_at")),
            "finishedAt": utc_iso(row.get("finished_at")),
        }
        for row in rows
    ]
