from __future__ import annotations

from collections import deque
from typing import Any

from ..contracts import (
    ConnectionTestResult,
    ConnectorDefinition,
    ConnectorFieldSchema,
    DirectorySnapshot,
    ExternalDepartmentRecord,
    ExternalUserRecord,
)
from .dingtalk_client import DingTalkAdminClient, DingTalkApiError


DINGTALK_DEFINITION = ConnectorDefinition(
    provider="dingtalk",
    category="collaboration",
    title_key="connectors.providers.dingtalk.title",
    description_key="connectors.providers.dingtalk.description",
    icon="dingtalk",
    capabilities=("sso", "directory", "bot"),
    fields=(
        ConnectorFieldSchema(
            key="corp_id",
            field_type="text",
            label_key="connectors.fields.dingtalkCorpId",
            required=False,
            placeholder_key="connectors.fields.dingtalkCorpIdPlaceholder",
            help_key="connectors.fields.dingtalkCorpIdHelp",
        ),
        ConnectorFieldSchema(
            key="client_id",
            field_type="text",
            label_key="connectors.fields.dingtalkClientId",
            required=True,
            placeholder_key="connectors.fields.dingtalkClientIdPlaceholder",
        ),
        ConnectorFieldSchema(
            key="client_secret",
            field_type="secret",
            label_key="connectors.fields.dingtalkClientSecret",
            required=True,
            placeholder_key="connectors.fields.appSecretPlaceholder",
        ),
        ConnectorFieldSchema(
            key="robot_code",
            field_type="text",
            label_key="connectors.fields.dingtalkRobotCode",
            required=False,
            placeholder_key="connectors.fields.dingtalkRobotCodePlaceholder",
            help_key="connectors.fields.dingtalkRobotCodeHelp",
        ),
        ConnectorFieldSchema(
            key="card_template_id",
            field_type="text",
            label_key="connectors.fields.dingtalkCardTemplateId",
            required=False,
            placeholder_key="connectors.fields.dingtalkCardTemplatePlaceholder",
            help_key="connectors.fields.dingtalkCardTemplateHelp",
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


def _normalize_dingtalk_root(raw_root: str) -> str:
    cleaned = str(raw_root or "").strip()
    if not cleaned or cleaned == "0":
        return "1"
    return cleaned


def _parse_dingtalk_department(
    raw: dict[str, Any],
    *,
    root_dept_id: str,
    order_hint: int = 0,
) -> ExternalDepartmentRecord | None:
    ext_id = str(raw.get("dept_id") or "").strip()
    if not ext_id or ext_id in ("0", "1", root_dept_id):
        return None
    parent_id = str(raw.get("parent_id") or "").strip()
    if parent_id in ("0", "1", root_dept_id):
        parent_id = ""
    leaders = [
        str(uid).strip()
        for uid in list(raw.get("dept_manager_userid_list") or [])
        if str(uid).strip()
    ]
    try:
        order = int(raw.get("order") if raw.get("order") is not None else order_hint)
    except (TypeError, ValueError):
        order = order_hint
    return ExternalDepartmentRecord(
        external_id=ext_id,
        name=str(raw.get("name") or ext_id).strip(),
        parent_external_id=parent_id,
        leader_external_user_ids=tuple(dict.fromkeys(leaders)),
        order=order,
        active=True,
    )


def _parse_dingtalk_user(raw: dict[str, Any], *, root_dept_id: str) -> ExternalUserRecord | None:
    userid = str(raw.get("userid") or "").strip()
    if not userid:
        return None
    dept_ids = [
        "0" if str(d).strip() in ("1", root_dept_id) else str(d).strip()
        for d in list(raw.get("dept_id_list") or [])
        if str(d).strip()
    ]
    primary_dept = dept_ids[0] if dept_ids else "0"
    leader_depts: list[str] = []
    for item in list(raw.get("leader_in_dept") or []):
        if isinstance(item, dict) and item.get("leader"):
            d_id = str(item.get("dept_id") or "").strip()
            if d_id and d_id not in ("1", root_dept_id):
                leader_depts.append(d_id)
    email = str(raw.get("org_email") or raw.get("email") or "").strip()
    active = bool(raw.get("active", True))
    return ExternalUserRecord(
        provider_user_id=userid,
        name=str(raw.get("name") or userid).strip(),
        external_user_id=userid,
        open_id=userid,
        union_id=str(raw.get("unionid") or "").strip(),
        employee_no=str(raw.get("job_number") or "").strip(),
        mobile=str(raw.get("mobile") or "").strip(),
        email=email,
        avatar=str(raw.get("avatar") or "").strip(),
        department_external_ids=tuple(dict.fromkeys(dept_ids)),
        primary_department_external_id=primary_dept,
        leader_of_department_external_ids=tuple(dict.fromkeys(leader_depts)),
        active=active,
    )


class DingTalkConnectorAdapter:
    definition = DINGTALK_DEFINITION

    def _client(self, config: dict[str, Any], secrets: dict[str, str]) -> DingTalkAdminClient:
        client_id = str(config.get("client_id") or "").strip()
        client_secret = str(secrets.get("client_secret") or "").strip()
        if not client_id or not client_secret:
            raise ValueError("DingTalk Client ID and Client Secret are required")
        return DingTalkAdminClient(client_id=client_id, client_secret=client_secret)

    async def test_connection(self, config: dict[str, Any], secrets: dict[str, str]) -> ConnectionTestResult:
        try:
            client = self._client(config, secrets)
            await client.get_openapi_access_token(force_refresh=True)
            await client.get_oapi_access_token(force_refresh=True)
        except DingTalkApiError as exc:
            return ConnectionTestResult(
                ok=False,
                summary_code="invalid_credentials",
                details={"dingtalkCode": exc.code, "message": exc.dingtalk_message},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, summary_code="network_error", details={"message": str(exc)})

        details: dict[str, Any] = {"tokenVerified": True}
        robot_code = str(config.get("robot_code") or config.get("client_id") or "").strip()
        try:
            await client.probe_stream_gateway()
            details["botAvailable"] = True
            details["botName"] = f"DingTalk Stream ({robot_code})"
        except Exception as exc:
            details["botAvailable"] = False
            details["botMessage"] = str(exc)

        try:
            scopes = await client.get_auth_scopes()
            org_scopes = scopes.get("auth_org_scopes") if isinstance(scopes.get("auth_org_scopes"), dict) else {}
            details["contactAvailable"] = True
            details["contactScopeDepartments"] = len(org_scopes.get("authed_dept") or [])
            details["contactScopeUsers"] = len(org_scopes.get("authed_user") or [])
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
        raw_root = str(directory_settings.get("root_external_dept_id") or "0").strip() or "0"
        root_dept_id = _normalize_dingtalk_root(raw_root)
        sync_leaders = bool(directory_settings.get("sync_department_leaders", True))

        dept_map: dict[str, ExternalDepartmentRecord] = {}
        raw_users_by_id: dict[str, dict[str, Any]] = {}
        warnings: list[str] = []
        explicit_user_ids: list[str] = []
        full_scope = True

        queue: deque[str] = deque([root_dept_id])
        visited_depts: set[str] = set()
        seed_user_depts: list[str] = [root_dept_id]
        order_counter = 0

        try:
            while queue:
                current_dept = queue.popleft()
                if current_dept in visited_depts:
                    continue
                visited_depts.add(current_dept)
                children = await client.list_sub_departments(current_dept)
                for child in children:
                    c_id = str(child.get("dept_id") or "").strip()
                    if not c_id:
                        continue
                    order_counter += 1
                    enriched = dict(child)
                    if sync_leaders:
                        try:
                            detail = await client.get_department(c_id)
                            if detail:
                                enriched.update(detail)
                        except DingTalkApiError:
                            pass
                    parsed = _parse_dingtalk_department(
                        enriched,
                        root_dept_id=root_dept_id,
                        order_hint=order_counter,
                    )
                    if parsed:
                        dept_map[parsed.external_id] = parsed
                        seed_user_depts.append(parsed.external_id)
                        queue.append(parsed.external_id)
        except DingTalkApiError as exc:
            if root_dept_id == "1":
                scopes = await client.get_auth_scopes()
                org_scopes = scopes.get("auth_org_scopes") if isinstance(scopes.get("auth_org_scopes"), dict) else {}
                authed_depts = [str(d).strip() for d in list(org_scopes.get("authed_dept") or []) if str(d).strip()]
                explicit_user_ids = [str(u).strip() for u in list(org_scopes.get("authed_user") or []) if str(u).strip()]
                seed_user_depts = []
                sub_queue: deque[str] = deque(authed_depts)
                while sub_queue:
                    d_id = sub_queue.popleft()
                    if d_id in visited_depts:
                        continue
                    visited_depts.add(d_id)
                    seed_user_depts.append(d_id)
                    if d_id != "1":
                        try:
                            detail = await client.get_department(d_id)
                            order_counter += 1
                            parsed = _parse_dingtalk_department(detail, root_dept_id=root_dept_id, order_hint=order_counter)
                            if parsed:
                                dept_map[parsed.external_id] = parsed
                        except DingTalkApiError as sub_exc:
                            warnings.append(f"Department {d_id}: {sub_exc.dingtalk_message}")
                    try:
                        for sub in await client.list_sub_departments(d_id):
                            sub_id = str(sub.get("dept_id") or "").strip()
                            if sub_id and sub_id not in visited_depts:
                                sub_queue.append(sub_id)
                    except DingTalkApiError:
                        pass
            else:
                raise exc

        for d_id in dict.fromkeys(seed_user_depts):
            try:
                batch = await client.list_department_users(d_id)
                for user_raw in batch:
                    uid = str(user_raw.get("userid") or "").strip()
                    if uid:
                        prev = raw_users_by_id.get(uid)
                        if prev is not None:
                            merged_depts = list(
                                dict.fromkeys([*(prev.get("dept_id_list") or []), *(user_raw.get("dept_id_list") or [])])
                            )
                            user_raw = {**prev, **user_raw, "dept_id_list": merged_depts}
                        raw_users_by_id[uid] = user_raw
            except DingTalkApiError as exc:
                if d_id != "1":
                    full_scope = False
                    warnings.append(f"Users in {d_id}: {exc.dingtalk_message}")

        for uid in dict.fromkeys(explicit_user_ids):
            if uid in raw_users_by_id:
                continue
            try:
                user_raw = await client.get_user(uid)
                if user_raw.get("userid"):
                    raw_users_by_id[str(user_raw["userid"]).strip()] = user_raw
            except DingTalkApiError as exc:
                full_scope = False
                warnings.append(f"User {uid}: {exc.dingtalk_message}")

        users = [
            parsed
            for raw in raw_users_by_id.values()
            if (parsed := _parse_dingtalk_user(raw, root_dept_id=root_dept_id)) is not None
        ]
        return DirectorySnapshot(
            departments=list(dept_map.values()),
            users=users,
            full_scope=full_scope,
            warnings=warnings,
        )
