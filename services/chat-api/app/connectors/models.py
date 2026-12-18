from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

CONNECTOR_COLLECTION = "identity_connectors"
POLICY_COLLECTION = "identity_connector_policies"
OAUTH_STATE_COLLECTION = "connector_oauth_states"
BOT_CONVERSATION_COLLECTION = "connector_bot_conversations"
EVENT_DEDUP_COLLECTION = "connector_event_dedup"
BOT_LEASE_COLLECTION = "connector_bot_leases"

USER_COLLECTION = "end_users"
USER_IDENTITY_COLLECTION = "user_identities"
USER_ORG_REL_COLLECTION = "end_user_org_relations"
DEPARTMENT_COLLECTION = "org_units"
POSITION_ROLE_COLLECTION = "position_roles"
USER_ROLE_COLLECTION = "employee_position_roles"

DEFAULT_MERGE_ORDER = ["employee_no", "mobile", "email"]


@dataclass(frozen=True)
class ExternalPrincipal:
    provider: str
    provider_user_id: str
    name: str
    external_user_id: str = ""
    open_id: str = ""
    union_id: str = ""
    employee_no: str = ""
    mobile: str = ""
    email: str = ""
    avatar: str = ""
    tenant_key: str = ""
    department_external_ids: tuple[str, ...] = ()
    raw_claims: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class SsoExchangeOutcome:
    session_payload: dict[str, Any]
    redirect_session_id: str = ""
    redirect_path: str = ""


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
