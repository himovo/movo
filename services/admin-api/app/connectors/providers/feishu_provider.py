from __future__ import annotations

from typing import Any

from ..contracts import (
    ConnectionTestResult,
    ConnectorDefinition,
    ConnectorFieldOption,
    ConnectorFieldSchema,
    DirectorySnapshot,
    ExternalDepartmentRecord,
    ExternalUserRecord,
)
from .feishu_client import DEFAULT_FEISHU_DOMAIN, FeishuAdminClient, FeishuApiError


FEISHU_DEFINITION = ConnectorDefinition(
    provider="feishu",
    category="collaboration",
    title_key="connectors.providers.feishu.title",
    description_key="connectors.providers.feishu.description",
    icon="feishu",
    capabilities=("sso", "directory", "bot"),
    fields=(
        ConnectorFieldSchema(
            key="domain",
            field_type="select",
            label_key="connectors.fields.feishuDomain",
            required=True,
            default=DEFAULT_FEISHU_DOMAIN,
            options=(
                ConnectorFieldOption(value="https://open.feishu.cn", label_key="connectors.fields.feishuChina"),
                ConnectorFieldOption(value="https://open.larksuite.com", label_key="connectors.fields.larkGlobal"),
            ),
        ),
        ConnectorFieldSchema(
            key="app_id",
            field_type="text",
            label_key="connectors.fields.appId",
            required=True,
            placeholder_key="connectors.fields.appIdPlaceholder",
        ),
        ConnectorFieldSchema(
            key="app_secret",
            field_type="secret",
            label_key="connectors.fields.appSecret",
            required=True,
            placeholder_key="connectors.fields.appSecretPlaceholder",
        ),
        ConnectorFieldSchema(
            key="verification_token",
            field_type="secret",
            label_key="connectors.fields.verificationToken",
            required=False,
            help_key="connectors.fields.webhookOptionalHelp",
        ),
        ConnectorFieldSchema(
            key="encrypt_key",
            field_type="secret",
            label_key="connectors.fields.encryptKey",
            required=False,
            help_key="connectors.fields.webhookOptionalHelp",
        ),
    ),
    supports_multi_instance=True,
)


def _is_feishu_user_active(raw: dict[str, Any]) -> bool:
    status = raw.get("status")
    if not isinstance(status, dict):
        return True
    if status.get("is_resigned") or status.get("is_frozen") or status.get("is_exited"):
        return False
    if "is_activated" in status and not status.get("is_activated"):
        return False
    return True


def _parse_feishu_department(raw: dict[str, Any]) -> ExternalDepartmentRecord | None:
    ext_id = str(raw.get("open_department_id") or raw.get("department_id") or "").strip()
    if not ext_id or ext_id == "0":
        return None
    parent_id = str(raw.get("parent_department_id") or "0").strip()
    leader_id = str(raw.get("leader_user_id") or "").strip()
    leaders: list[str] = [leader_id] if leader_id else []
    for item in list(raw.get("leaders") or []):
        if isinstance(item, dict) and item.get("leaderID"):
            leaders.append(str(item["leaderID"]).strip())
    status = raw.get("status")
    is_deleted = bool(status.get("is_deleted")) if isinstance(status, dict) else False
    try:
        order = int(raw.get("order") or 0)
    except (TypeError, ValueError):
        order = 0
    return ExternalDepartmentRecord(
        external_id=ext_id,
        name=str(raw.get("name") or ext_id).strip(),
        parent_external_id="" if parent_id == "0" else parent_id,
        leader_external_user_ids=tuple(dict.fromkeys(leaders)),
        order=order,
        active=not is_deleted,
    )


def _parse_feishu_user(raw: dict[str, Any]) -> ExternalUserRecord | None:
    open_id = str(raw.get("open_id") or "").strip()
    user_id = str(raw.get("user_id") or "").strip()
    provider_uid = open_id or user_id
    if not provider_uid:
        return None
    dept_ids = [str(item).strip() for item in list(raw.get("department_ids") or []) if str(item).strip()]
    orders = list(raw.get("orders") or [])
    primary_dept = dept_ids[0] if dept_ids else "0"
    leader_depts: list[str] = []
    for order_item in orders:
        if not isinstance(order_item, dict):
            continue
        d_id = str(order_item.get("department_id") or "").strip()
        if order_item.get("is_primary_dept") and d_id:
            primary_dept = d_id
    if raw.get("is_leader") and primary_dept and primary_dept != "0":
        leader_depts.append(primary_dept)
    avatar_obj = raw.get("avatar") if isinstance(raw.get("avatar"), dict) else {}
    avatar = str(avatar_obj.get("avatar_240") or avatar_obj.get("avatar_origin") or raw.get("avatar_url") or "").strip()
    email = str(raw.get("enterprise_email") or raw.get("email") or "").strip()
    return ExternalUserRecord(
        provider_user_id=provider_uid,
        name=str(raw.get("name") or raw.get("en_name") or provider_uid).strip(),
        external_user_id=user_id,
        open_id=open_id,
        union_id=str(raw.get("union_id") or "").strip(),
        employee_no=str(raw.get("employee_no") or "").strip(),
        mobile=str(raw.get("mobile") or "").strip(),
        email=email,
        avatar=avatar,
        department_external_ids=tuple(dict.fromkeys(dept_ids)),
        primary_department_external_id=primary_dept,
        leader_of_department_external_ids=tuple(dict.fromkeys(leader_depts)),
        active=_is_feishu_user_active(raw),
    )


class FeishuConnectorAdapter:
    definition = FEISHU_DEFINITION

    def _client(self, config: dict[str, Any], secrets: dict[str, str]) -> FeishuAdminClient:
        app_id = str(config.get("app_id") or "").strip()
        app_secret = str(secrets.get("app_secret") or "").strip()
        domain = str(config.get("domain") or DEFAULT_FEISHU_DOMAIN).strip()
        if not app_id or not app_secret:
            raise ValueError("Feishu App ID and App Secret are required")
        return FeishuAdminClient(app_id=app_id, app_secret=app_secret, domain=domain)

    async def test_connection(self, config: dict[str, Any], secrets: dict[str, str]) -> ConnectionTestResult:
        try:
            client = self._client(config, secrets)
            await client.get_tenant_access_token(force_refresh=True)
        except FeishuApiError as exc:
            return ConnectionTestResult(
                ok=False,
                summary_code="invalid_credentials",
                details={"feishuCode": exc.code, "message": exc.feishu_message},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, summary_code="network_error", details={"message": str(exc)})

        details: dict[str, Any] = {"tokenVerified": True}
        try:
            bot = await client.get_bot_info()
            details["botAvailable"] = True
            details["botName"] = str(bot.get("app_name") or "")
            details["botOpenId"] = str(bot.get("open_id") or "")
        except Exception as exc:
            details["botAvailable"] = False
            details["botMessage"] = str(exc)

        try:
            scopes = await client.get_contact_scopes()
            dept_count = len(scopes.get("department_ids") or [])
            user_count = len(scopes.get("user_ids") or [])
            details["contactAvailable"] = True
            details["contactScopeDepartments"] = dept_count
            details["contactScopeUsers"] = user_count
        except Exception as exc:
            details["contactAvailable"] = False
            details["contactMessage"] = str(exc)

        return ConnectionTestResult(ok=True, summary_code="connected", details=details)

    async def fetch_directory(
        self,
        config: dict[str, Any],
        secrets: dict[str, str],
        directory_settings: dict[str, Any],
    ) -> DirectorySnapshot:
        client = self._client(config, secrets)
        root_ext_id = str(directory_settings.get("root_external_dept_id") or "0").strip() or "0"
        dept_map: dict[str, ExternalDepartmentRecord] = {}
        raw_users_by_id: dict[str, dict[str, Any]] = {}
        warnings: list[str] = []
        seed_dept_ids: list[str] = []
        explicit_user_ids: list[str] = []
        full_scope = True

        try:
            children = await client.list_child_departments(root_ext_id, fetch_child=True)
            for raw_dept in children:
                parsed = _parse_feishu_department(raw_dept)
                if parsed:
                    dept_map[parsed.external_id] = parsed
            seed_dept_ids = [root_ext_id, *dept_map.keys()]
        except FeishuApiError as exc:
            if exc.code in (40004, 40013, 99991672) and root_ext_id == "0":
                scopes = await client.get_contact_scopes()
                scoped_depts = [str(d).strip() for d in list(scopes.get("department_ids") or []) if str(d).strip()]
                explicit_user_ids = [str(u).strip() for u in list(scopes.get("user_ids") or []) if str(u).strip()]
                for d_id in scoped_depts:
                    if d_id == "0":
                        seed_dept_ids.append("0")
                        continue
                    try:
                        raw_d = await client.get_department(d_id)
                        parsed = _parse_feishu_department(raw_d)
                        if parsed:
                            dept_map[parsed.external_id] = parsed
                        sub_depts = await client.list_child_departments(d_id, fetch_child=True)
                        for sub in sub_depts:
                            sub_parsed = _parse_feishu_department(sub)
                            if sub_parsed:
                                dept_map[sub_parsed.external_id] = sub_parsed
                    except FeishuApiError as sub_exc:
                        warnings.append(f"Department {d_id}: {sub_exc.feishu_message}")
                seed_dept_ids.extend(dept_map.keys())
            else:
                raise

        for dept_id in dict.fromkeys(seed_dept_ids):
            try:
                batch = await client.list_department_users(dept_id)
                for user_raw in batch:
                    key = str(user_raw.get("open_id") or user_raw.get("user_id") or "").strip()
                    if key:
                        prev = raw_users_by_id.get(key)
                        if prev is not None:
                            merged_depts = list(
                                dict.fromkeys([*(prev.get("department_ids") or []), *(user_raw.get("department_ids") or [])])
                            )
                            user_raw = {**prev, **user_raw, "department_ids": merged_depts}
                        raw_users_by_id[key] = user_raw
            except FeishuApiError as exc:
                if dept_id != "0":
                    full_scope = False
                    warnings.append(f"Users in {dept_id}: {exc.feishu_message}")

        for u_id in dict.fromkeys(explicit_user_ids):
            if u_id in raw_users_by_id:
                continue
            try:
                user_raw = await client.get_user(u_id)
                key = str(user_raw.get("open_id") or user_raw.get("user_id") or "").strip()
                if key:
                    raw_users_by_id[key] = user_raw
            except FeishuApiError as exc:
                full_scope = False
                warnings.append(f"User {u_id}: {exc.feishu_message}")

        users = [parsed for raw in raw_users_by_id.values() if (parsed := _parse_feishu_user(raw)) is not None]
        return DirectorySnapshot(
            departments=list(dept_map.values()),
            users=users,
            full_scope=full_scope,
            warnings=warnings,
        )
