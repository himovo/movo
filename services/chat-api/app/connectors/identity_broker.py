from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any

from bson import ObjectId
from fastapi import Request

from app.api.endpoints.auth import _create_session, _ensure_root_department
from app.core.db import get_db
from app.core.product_edition import member_limit
from app.core.tenant import DEFAULT_MAIN_ID, resolve_main_id
from app.product.extensions import get_product_extension
from app.services.end_user_tenant_access import load_tenant_candidates
from .models import (
    DEPARTMENT_COLLECTION,
    ExternalPrincipal,
    POSITION_ROLE_COLLECTION,
    USER_COLLECTION,
    USER_IDENTITY_COLLECTION,
    USER_ORG_REL_COLLECTION,
    USER_ROLE_COLLECTION,
    normalize_email,
    normalize_phone,
    phone_variants,
)
from .store import load_tenant_policy

FULL_ACCESS_ROLE_KEY = "full_access_admin"
ALL_CAPABILITIES = {
    "content_generation": True,
    "image_generation": True,
    "code_generation": True,
    "browser_automation": True,
    "internal_knowledge": True,
}


class IdentityResolutionError(RuntimeError):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _now() -> datetime:
    return datetime.utcnow()


async def _assert_tenant_seat_available(main_id: str) -> dict[str, Any]:
    db = get_db()
    org = await db["organizations"].find_one({"main_id": main_id}) or {"main_id": main_id}
    limit = member_limit(org)
    if limit is not None:
        current = await db[USER_COLLECTION].count_documents({"main_id": main_id, "status": "active"})
        if current >= limit:
            raise IdentityResolutionError("sso_member_limit_reached")
    return org


async def _resolve_jit_departments(
    main_id: str,
    connector_id: str,
    ext_dept_ids: tuple[str, ...],
    default_department_id: str,
) -> tuple[str, list[str]]:
    db = get_db()
    mapped: list[str] = []
    if ext_dept_ids:
        rows = await db[DEPARTMENT_COLLECTION].find(
            {
                "main_id": main_id,
                "connector_id": connector_id,
                "source_dept_id": {"$in": list(ext_dept_ids)},
                "status": "active",
            },
            {"_id": 1},
        ).to_list(length=50)
        mapped = [str(row["_id"]) for row in rows]
    if not mapped and default_department_id and ObjectId.is_valid(default_department_id):
        dep = await db[DEPARTMENT_COLLECTION].find_one(
            {"_id": ObjectId(default_department_id), "main_id": main_id, "status": "active"},
            {"_id": 1},
        )
        if dep:
            mapped = [str(dep["_id"])]
    if not mapped:
        root_id = await _ensure_root_department(main_id)
        mapped = [root_id]
    return mapped[0], list(dict.fromkeys(mapped))


async def _assign_default_roles_if_empty(
    main_id: str,
    user_id: str,
    requested_role_ids: list[str],
    requested_primary_id: str,
    connector_id: str,
) -> None:
    db = get_db()
    existing = await db[USER_ROLE_COLLECTION].count_documents({"main_id": main_id, "user_id": user_id})
    if existing > 0:
        return
    cleaned = [str(item).strip() for item in requested_role_ids if str(item).strip()]
    role_ids: list[str] = []
    if cleaned:
        valid = await db[POSITION_ROLE_COLLECTION].find(
            {"main_id": main_id, "_id": {"$in": cleaned}, "status": "active"},
            {"_id": 1},
        ).to_list(length=50)
        role_ids = [str(item["_id"]) for item in valid]
    if not role_ids:
        fallback = await db[POSITION_ROLE_COLLECTION].find_one(
            {"main_id": main_id, "status": "active"},
            sort=[("protected", 1), ("created_at", 1)],
        )
        if fallback:
            role_ids = [str(fallback["_id"])]
        else:
            now = _now()
            full_doc = await db[POSITION_ROLE_COLLECTION].find_one(
                {"main_id": main_id, "system_key": FULL_ACCESS_ROLE_KEY}
            )
            if not full_doc:
                role_id = uuid.uuid4().hex
                await db[POSITION_ROLE_COLLECTION].insert_one(
                    {
                        "_id": role_id,
                        "main_id": main_id,
                        "name": "Default Employee",
                        "description": "",
                        "status": "active",
                        "protected": False,
                        "system_key": "",
                        "capabilities": dict(ALL_CAPABILITIES),
                        "created_at": now,
                        "updated_at": now,
                    }
                )
                role_ids = [role_id]
            else:
                role_ids = [str(full_doc["_id"])]
    primary_id = requested_primary_id if requested_primary_id in role_ids else role_ids[0]
    now = _now()
    await db[USER_ROLE_COLLECTION].insert_many(
        [
            {
                "main_id": main_id,
                "user_id": user_id,
                "role_id": rid,
                "is_primary": rid == primary_id,
                "assigned_by": f"connector:{connector_id}",
                "created_at": now,
                "updated_at": now,
            }
            for rid in dict.fromkeys(role_ids)
        ]
    )


async def resolve_or_provision_user(
    connector: dict[str, Any],
    principal: ExternalPrincipal,
) -> dict[str, Any]:
    db = get_db()
    main_id = resolve_main_id(connector.get("main_id"))
    if not main_id or main_id == DEFAULT_MAIN_ID:
        raise IdentityResolutionError("sso_invalid_tenant")
    connector_id = str(connector["_id"])
    provider = str(connector.get("provider") or principal.provider)
    sso_cfg = dict(connector.get("sso") or {})
    policy = await load_tenant_policy(main_id)

    candidate_ids = [v for v in (principal.provider_user_id, principal.open_id, principal.external_user_id) if v]
    user_doc: dict[str, Any] | None = None
    bound_identity: dict[str, Any] | None = None

    if candidate_ids:
        bound_identity = await db[USER_IDENTITY_COLLECTION].find_one(
            {
                "main_id": main_id,
                "connector_id": connector_id,
                "provider": provider,
                "$or": [
                    {"provider_user_id": {"$in": candidate_ids}},
                    {"open_id": {"$in": candidate_ids}},
                    {"external_user_id": {"$in": candidate_ids}},
                ],
            }
        )
        if bound_identity and ObjectId.is_valid(str(bound_identity.get("user_id") or "")):
            user_doc = await db[USER_COLLECTION].find_one(
                {"_id": ObjectId(str(bound_identity["user_id"])), "main_id": main_id}
            )

    if user_doc is None and principal.union_id:
        union_row = await db[USER_IDENTITY_COLLECTION].find_one(
            {"main_id": main_id, "provider": provider, "union_id": principal.union_id}
        )
        if union_row and ObjectId.is_valid(str(union_row.get("user_id") or "")):
            user_doc = await db[USER_COLLECTION].find_one(
                {"_id": ObjectId(str(union_row["user_id"])), "main_id": main_id}
            )

    if user_doc is None and bool(policy.get("auto_link_on_match", True)):
        for key in policy.get("merge_match_order") or ["employee_no", "mobile", "email"]:
            if key == "employee_no" and principal.employee_no.strip():
                user_doc = await db[USER_COLLECTION].find_one(
                    {"main_id": main_id, "employee_no": principal.employee_no.strip()}
                )
            elif key == "mobile":
                variants = phone_variants(principal.mobile)
                if variants:
                    user_doc = await db[USER_COLLECTION].find_one(
                        {"main_id": main_id, "mobile": {"$in": variants}}
                    )
            elif key == "email" and normalize_email(principal.email):
                mail = normalize_email(principal.email)
                user_doc = await db[USER_COLLECTION].find_one(
                    {"main_id": main_id, "email": {"$regex": f"^{re.escape(mail)}$", "$options": "i"}}
                )
            elif key == "login_name":
                names = [
                    v.strip()
                    for v in (principal.external_user_id, principal.employee_no, normalize_email(principal.email).split("@")[0])
                    if v and v.strip()
                ]
                if names:
                    user_doc = await db[USER_COLLECTION].find_one(
                        {"main_id": main_id, "login_name": {"$in": names}}
                    )
            if user_doc is not None:
                break

    now = _now()
    normalized_mobile = normalize_phone(principal.mobile)
    normalized_mail = normalize_email(principal.email)

    if user_doc is None:
        if not bool(sso_cfg.get("auto_provision", True)):
            raise IdentityResolutionError("sso_user_not_provisioned")
        org = await _assert_tenant_seat_available(main_id)
        primary_dept, dept_ids = await _resolve_jit_departments(
            main_id,
            connector_id,
            principal.department_external_ids,
            str(sso_cfg.get("default_department_id") or ""),
        )
        new_user: dict[str, Any] = {
            "main_id": main_id,
            "org_name": str(org.get("org_name") or main_id),
            "space_type": "enterprise",
            "name": principal.name.strip() or principal.provider_user_id,
            "mobile": normalized_mobile,
            "email": normalized_mail,
            "employee_no": principal.employee_no.strip(),
            "status": "active",
            "source": provider,
            "source_user_id": principal.external_user_id or principal.provider_user_id,
            "primary_org_id": primary_dept,
            "created_at": now,
            "updated_at": now,
        }
        if principal.avatar.strip():
            new_user["avatar"] = principal.avatar.strip()
        inserted = await db[USER_COLLECTION].insert_one(new_user)
        new_user["_id"] = inserted.inserted_id
        user_doc = new_user
        user_id = str(inserted.inserted_id)
        await db[USER_ORG_REL_COLLECTION].insert_many(
            [
                {
                    "main_id": main_id,
                    "user_id": user_id,
                    "org_id": did,
                    "is_primary": did == primary_dept,
                    "created_at": now,
                    "updated_at": now,
                }
                for did in dept_ids
            ]
        )
        await _assign_default_roles_if_empty(
            main_id,
            user_id,
            list(sso_cfg.get("default_role_ids") or []),
            str(sso_cfg.get("primary_role_id") or ""),
            connector_id,
        )
    else:
        if str(user_doc.get("status") or "active") != "active":
            raise IdentityResolutionError("sso_user_disabled")
        user_id = str(user_doc["_id"])
        if bool(sso_cfg.get("sync_profile_on_login", True)):
            patch: dict[str, Any] = {"updated_at": now}
            if principal.name.strip() and not user_doc.get("name"):
                patch["name"] = principal.name.strip()
            if normalized_mobile and not user_doc.get("mobile"):
                patch["mobile"] = normalized_mobile
            if normalized_mail and not user_doc.get("email"):
                patch["email"] = normalized_mail
            if principal.employee_no.strip() and not user_doc.get("employee_no"):
                patch["employee_no"] = principal.employee_no.strip()
            if principal.avatar.strip() and not user_doc.get("avatar_object_path") and not user_doc.get("avatar"):
                patch["avatar"] = principal.avatar.strip()
            if len(patch) > 1:
                await db[USER_COLLECTION].update_one({"_id": user_doc["_id"]}, {"$set": patch})
                user_doc.update(patch)
        await _assign_default_roles_if_empty(
            main_id,
            user_id,
            list(sso_cfg.get("default_role_ids") or []),
            str(sso_cfg.get("primary_role_id") or ""),
            connector_id,
        )

    await db[USER_IDENTITY_COLLECTION].update_one(
        {
            "main_id": main_id,
            "connector_id": connector_id,
            "provider": provider,
            "provider_user_id": principal.provider_user_id,
        },
        {
            "$set": {
                "user_id": str(user_doc["_id"]),
                "connector_name": str(connector.get("name") or provider),
                "external_user_id": principal.external_user_id,
                "open_id": principal.open_id,
                "union_id": principal.union_id,
                "employee_no": principal.employee_no.strip(),
                "external_name": principal.name.strip(),
                "external_email": normalized_mail,
                "external_mobile": normalized_mobile,
                "external_avatar": principal.avatar.strip(),
                "tenant_key": principal.tenant_key,
                "bind_status": "bound",
                "last_sync_at": now,
                "updated_at": now,
            },
            "$setOnInsert": {"created_at": now, "is_primary": bound_identity is None},
        },
        upsert=True,
    )
    return user_doc


async def mint_sso_session(
    connector: dict[str, Any],
    principal: ExternalPrincipal,
    *,
    request: Request | None = None,
    accept_language: str | None = None,
) -> dict[str, Any]:
    db = get_db()
    user_doc = await resolve_or_provision_user(connector, principal)
    main_id = resolve_main_id(user_doc.get("main_id"))

    login_policy = get_product_extension().login_access_policy
    if login_policy is not None and request is not None:
        denied = await login_policy.check_login(
            db,
            main_id=main_id,
            user_id=str(user_doc["_id"]),
            request=request,
            accept_language=accept_language,
        )
        if denied:
            raise IdentityResolutionError("sso_login_denied", denied)

    linked_user_docs = [user_doc]
    if principal.union_id:
        union_rows = await db[USER_IDENTITY_COLLECTION].find(
            {"provider": str(connector.get("provider") or principal.provider), "union_id": principal.union_id, "bind_status": "bound"},
            {"user_id": 1},
        ).to_list(length=50)
        other_oids = [
            ObjectId(str(r["user_id"]))
            for r in union_rows
            if ObjectId.is_valid(str(r.get("user_id") or "")) and str(r["user_id"]) != str(user_doc["_id"])
        ]
        if other_oids:
            others = await db[USER_COLLECTION].find({"_id": {"$in": other_oids}, "status": "active"}).to_list(length=50)
            linked_user_docs.extend(others)

    candidates = await load_tenant_candidates(db, linked_user_docs)
    return await _create_session(user_doc, candidates, sso_connector_id=str(connector["_id"]))
