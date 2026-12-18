from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from bson import ObjectId

from app.core.db import get_db
from app.core.product_edition import assert_member_capacity
from app.position_roles.constants import POSITION_ROLE_COLLECTION, USER_ROLE_COLLECTION
from app.position_roles.repository import PositionRoleRepository
from app.repositories.directory_repository import (
    USER_COLLECTION,
    USER_IDENTITY_COLLECTION,
    USER_ORG_REL_COLLECTION,
)
from app.services.employee_tenant_identity import employee_tenant_fields
from .contracts import ExternalUserRecord

USER_SESSION_COLLECTION = "end_user_sessions"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def normalize_phone(raw: str) -> str:
    cleaned = re.sub(r"[\s\-().]", "", str(raw or "").strip())
    if cleaned.startswith("+86"):
        cleaned = cleaned[3:]
    elif cleaned.startswith("0086"):
        cleaned = cleaned[4:]
    return cleaned


def phone_variants(raw: str) -> list[str]:
    base = normalize_phone(raw)
    if not base:
        return []
    variants = [base, f"+86{base}", f"0086{base}"]
    raw_stripped = str(raw or "").strip()
    if raw_stripped and raw_stripped not in variants:
        variants.append(raw_stripped)
    return variants


def normalize_email(raw: str) -> str:
    return str(raw or "").strip().lower()


async def resolve_assignable_roles(
    main_id: str,
    requested_role_ids: list[str],
    requested_primary_id: str,
) -> tuple[list[str], str]:
    db = get_db()
    role_repo = PositionRoleRepository()
    cleaned = list(dict.fromkeys(str(item).strip() for item in requested_role_ids if str(item).strip()))
    if cleaned:
        valid_rows = await db[POSITION_ROLE_COLLECTION].find(
            {"main_id": main_id, "_id": {"$in": cleaned}, "status": "active"},
            {"_id": 1},
        ).to_list(length=50)
        valid_ids = [str(row["_id"]) for row in valid_rows]
        if valid_ids:
            primary = requested_primary_id if requested_primary_id in valid_ids else valid_ids[0]
            return valid_ids, primary

    any_active = await db[POSITION_ROLE_COLLECTION].find_one(
        {"main_id": main_id, "status": "active"},
        sort=[("protected", 1), ("created_at", 1)],
    )
    if any_active:
        role_id = str(any_active["_id"])
        return [role_id], role_id

    full_role = await role_repo.ensure_full_access_role(main_id)
    role_id = str(full_role["_id"])
    return [role_id], role_id


async def find_existing_user_for_external(
    main_id: str,
    connector_id: str,
    provider: str,
    record: ExternalUserRecord,
    merge_order: list[str],
) -> tuple[dict[str, Any] | None, dict[str, Any] | None, bool]:
    """Return (user_doc, identity_doc, matched_by_merge_rule)."""
    db = get_db()
    candidate_ids = [item for item in (record.provider_user_id, record.open_id, record.external_user_id) if item]
    if candidate_ids:
        identity = await db[USER_IDENTITY_COLLECTION].find_one(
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
        if identity and ObjectId.is_valid(str(identity.get("user_id") or "")):
            user = await db[USER_COLLECTION].find_one({"_id": ObjectId(str(identity["user_id"])), "main_id": main_id})
            if user:
                return user, identity, False

    if record.union_id:
        union_identity = await db[USER_IDENTITY_COLLECTION].find_one(
            {"main_id": main_id, "provider": provider, "union_id": record.union_id}
        )
        if union_identity and ObjectId.is_valid(str(union_identity.get("user_id") or "")):
            user = await db[USER_COLLECTION].find_one(
                {"_id": ObjectId(str(union_identity["user_id"])), "main_id": main_id}
            )
            if user:
                return user, None, True

    for key in merge_order:
        if key == "employee_no" and record.employee_no.strip():
            user = await db[USER_COLLECTION].find_one(
                {"main_id": main_id, "employee_no": record.employee_no.strip()}
            )
            if user:
                return user, None, True
        elif key == "mobile":
            variants = phone_variants(record.mobile)
            if variants:
                user = await db[USER_COLLECTION].find_one({"main_id": main_id, "mobile": {"$in": variants}})
                if user:
                    return user, None, True
        elif key == "email" and normalize_email(record.email):
            email = normalize_email(record.email)
            user = await db[USER_COLLECTION].find_one(
                {"main_id": main_id, "email": {"$regex": f"^{re.escape(email)}$", "$options": "i"}}
            )
            if user:
                return user, None, True
        elif key == "login_name":
            candidates = [
                value.strip()
                for value in (record.external_user_id, record.employee_no, normalize_email(record.email).split("@")[0])
                if value and value.strip()
            ]
            if candidates:
                user = await db[USER_COLLECTION].find_one({"main_id": main_id, "login_name": {"$in": candidates}})
                if user:
                    return user, None, True

    return None, None, False


async def upsert_external_user(
    *,
    main_id: str,
    org_name: str,
    connector_id: str,
    connector_name: str,
    provider: str,
    record: ExternalUserRecord,
    department_ids: list[str],
    primary_department_id: str,
    role_ids: list[str],
    primary_role_id: str,
    merge_order: list[str],
    auto_link_on_match: bool,
) -> tuple[str, str]:
    """Synchronize one external user and return (movo_user_id, outcome)."""
    db = get_db()
    now = utcnow()
    user_doc, identity_doc, matched_by_rule = await find_existing_user_for_external(
        main_id, connector_id, provider, record, merge_order
    )
    if matched_by_rule and not auto_link_on_match:
        user_doc = None

    normalized_mobile = normalize_phone(record.mobile)
    normalized_mail = normalize_email(record.email)
    outcome = "updated"

    if user_doc is None:
        if not record.active:
            return "", "skipped_inactive"
        await assert_member_capacity(main_id)
        new_doc: dict[str, Any] = {
            "main_id": main_id,
            **employee_tenant_fields(main_id, org_name),
            "name": record.name.strip() or record.provider_user_id,
            "mobile": normalized_mobile,
            "email": normalized_mail,
            "employee_no": record.employee_no.strip(),
            "status": "active",
            "source": provider,
            "source_user_id": record.external_user_id or record.provider_user_id,
            "primary_org_id": primary_department_id,
            "created_at": now,
            "updated_at": now,
        }
        if record.avatar.strip():
            new_doc["avatar"] = record.avatar.strip()
        inserted = await db[USER_COLLECTION].insert_one(new_doc)
        user_id = str(inserted.inserted_id)
        outcome = "created"
    else:
        user_id = str(user_doc["_id"])
        if not record.active:
            await deactivate_user_binding(main_id, connector_id, provider, user_id, record.provider_user_id)
            return user_id, "deactivated"
        updates: dict[str, Any] = {
            "name": record.name.strip() or str(user_doc.get("name") or ""),
            "primary_org_id": primary_department_id or str(user_doc.get("primary_org_id") or ""),
            "status": "active",
            "updated_at": now,
        }
        if normalized_mobile:
            updates["mobile"] = normalized_mobile
        if normalized_mail:
            updates["email"] = normalized_mail
        if record.employee_no.strip():
            updates["employee_no"] = record.employee_no.strip()
        if record.avatar.strip() and not user_doc.get("avatar_object_path"):
            updates["avatar"] = record.avatar.strip()
        await db[USER_COLLECTION].update_one({"_id": user_doc["_id"], "main_id": main_id}, {"$set": updates})
        outcome = "linked" if matched_by_rule and identity_doc is None else "updated"

    unique_depts = list(dict.fromkeys([d for d in [primary_department_id, *department_ids] if d]))
    if unique_depts:
        await db[USER_ORG_REL_COLLECTION].delete_many({"main_id": main_id, "user_id": user_id})
        await db[USER_ORG_REL_COLLECTION].insert_many(
            [
                {
                    "main_id": main_id,
                    "user_id": user_id,
                    "org_id": dept_id,
                    "is_primary": dept_id == unique_depts[0],
                    "created_at": now,
                    "updated_at": now,
                }
                for dept_id in unique_depts
            ]
        )

    existing_roles = await db[USER_ROLE_COLLECTION].count_documents({"main_id": main_id, "user_id": user_id})
    if existing_roles == 0 and role_ids:
        await PositionRoleRepository().replace_user_roles(
            main_id, user_id, role_ids, primary_role_id, actor=f"connector:{connector_id}"
        )

    await db[USER_IDENTITY_COLLECTION].update_one(
        {
            "main_id": main_id,
            "connector_id": connector_id,
            "provider": provider,
            "provider_user_id": record.provider_user_id,
        },
        {
            "$set": {
                "user_id": user_id,
                "connector_name": connector_name,
                "external_user_id": record.external_user_id,
                "open_id": record.open_id,
                "union_id": record.union_id,
                "employee_no": record.employee_no.strip(),
                "external_name": record.name.strip(),
                "external_email": normalized_mail,
                "external_mobile": normalized_mobile,
                "external_avatar": record.avatar.strip(),
                "bind_status": "bound",
                "last_sync_at": now,
                "updated_at": now,
            },
            "$setOnInsert": {"created_at": now, "is_primary": outcome == "created"},
        },
        upsert=True,
    )
    return user_id, outcome


async def deactivate_user_binding(
    main_id: str,
    connector_id: str,
    provider: str,
    user_id: str,
    provider_user_id: str,
) -> int:
    """Deactivate departed binding; disable user and revoke sessions if no active identity remains."""
    db = get_db()
    now = utcnow()
    await db[USER_IDENTITY_COLLECTION].update_many(
        {
            "main_id": main_id,
            "connector_id": connector_id,
            "provider": provider,
            "user_id": user_id,
            "provider_user_id": provider_user_id,
        },
        {"$set": {"bind_status": "inactive", "last_sync_at": now, "updated_at": now}},
    )
    remaining_active = await db[USER_IDENTITY_COLLECTION].count_documents(
        {"main_id": main_id, "user_id": user_id, "bind_status": "bound"}
    )
    if remaining_active > 0 or not ObjectId.is_valid(user_id):
        return 0
    user_doc = await db[USER_COLLECTION].find_one({"_id": ObjectId(user_id), "main_id": main_id})
    if not user_doc:
        return 0
    if user_doc.get("source") == "local" and user_doc.get("password_hash"):
        return 0
    await db[USER_COLLECTION].update_one(
        {"_id": ObjectId(user_id), "main_id": main_id},
        {"$set": {"status": "disabled", "updated_at": now}},
    )
    revoked = await db[USER_SESSION_COLLECTION].update_many(
        {"main_id": main_id, "user_id": user_id, "status": "active"},
        {"$set": {"status": "revoked", "updated_at": now}},
    )
    return int(revoked.modified_count)
