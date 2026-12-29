"""Recheck the lease and current speaker before the Host publishes a claimed revision."""

import asyncio
import os
from pathlib import Path

from bson import ObjectId
from fastapi import APIRouter, Header, HTTPException
from pydantic import Field

from app.api.endpoints.dsh_chat import _require_desktop_preset_capability
from app.api.endpoints.dsh_model_gateway import _token_service
from app.core.db import get_db
from app.core.quota_policy import assert_quota_available
from app.core.tenant import add_main_scope
from app.dsh_runtime.application import dsh_runtime_application
from app.dsh_runtime.bindings import KernelBindingRepository

from app.execution_isolation.personal_space import ensure_personal_capacity, personal_space_key
from app.execution_isolation.script_backend import container_backend_enabled
from .tool_scope import Upload, grant
from .access import target
from .contracts import Admission
from .resources import admit

router = APIRouter(tags=["dsh-internal"])


class Claim(Admission):
    steering_id: str = Field(default="", max_length=128)
    revision: int = Field(default=1, ge=1)
    uploads: list[Upload] = Field(default_factory=list, max_length=20)
    size: int = Field(default=0, ge=0, le=256 * 1024 ** 2)
    session_id: str = Field(min_length=1, max_length=256)
    run_id: str = Field(min_length=1, max_length=256)


@router.post("/internal/dsh/model/generate/steering-check")
async def check_claim(body: Claim, authorization: str = Header(default="")):
    if not authorization.startswith("Bearer "):
        raise HTTPException(401)
    try:
        claims = _token_service().verify(authorization[7:])
    except (ValueError, KeyError, TypeError) as exc:
        raise HTTPException(401) from exc
    # A tenant-only model lease must never borrow the owner or another speaker.
    tenant, user = claims.tenant_id, claims.user_id
    if not tenant or not ObjectId.is_valid(user):
        raise HTTPException(403)
    db = get_db()
    source = await KernelBindingRepository(db).by_kernel_session_for_tenant(
        body.session_id, tenant_id=tenant,
    )
    if (not source or not source.get("current") or source.get("profile_version") != claims.profile_version
            or source.get("model_instance_id") != claims.model_instance_id):
        raise HTTPException(403)
    device = None
    if source.get("execution_location") == "desktop":
        if not source.get("device_id"):
            raise HTTPException(403)
        device = body.session_id, source["device_id"]
    try:
        args = db, tenant, user, source["conversation_id"], body.run_id
        await target(*args, desktop=device)
        account = await db.end_users.find_one(add_main_scope({"_id": ObjectId(user), "status": "active"}, tenant))
        if not account:
            raise HTTPException(403)
        await assert_quota_available(tenant, account)
        if device:
            await _require_desktop_preset_capability(tenant, user, source.get("preset_id") or "code")
        if not device and body.size:
            if not body.uploads or sum(item.size for item in body.uploads) != body.size:
                raise PermissionError("upload_unavailable")
            if container_backend_enabled():
                root = Path(os.environ.get("MOVO_SANDBOX_WORKSPACE_ROOT", "/workspaces"))
                space = root / "personal" / personal_space_key(tenant, user)
                await asyncio.to_thread(ensure_personal_capacity, space, body.size)
        await admit(dsh_runtime_application, body, tenant, user)
        # Reference authorization and topic policy are asynchronous. Close the
        # membership-change window before the caller makes the resources visible.
        async def recheck():
            current = await target(*args, desktop=device)
            if any(current.get(k) != source.get(k) for k in (
                "kernel_session_id", "binding_id", "profile_version", "model_instance_id", "runtime_id",
            )):
                raise HTTPException(403)
            return current

        current = await recheck()
        scope = await grant(db, body, tenant, user, current, recheck=recheck)
    except (PermissionError, LookupError, ValueError) as exc:
        raise HTTPException(403) from exc
    return {"allowed": True, **scope}
