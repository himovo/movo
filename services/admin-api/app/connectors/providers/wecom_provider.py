from __future__ import annotations

from typing import Any

from ..contracts import (
    ConnectionTestResult,
    ConnectorDefinition,
    ConnectorFieldSchema,
    DirectorySnapshot,
    ExternalDepartmentRecord,
    ExternalUserRecord,
)
from .wecom_client import WeComAdminClient, WeComApiError, probe_wecom_aibot_ws


WECOM_DEFINITION = ConnectorDefinition(
    provider="wecom",
    category="collaboration",
    title_key="connectors.providers.wecom.title",
    description_key="connectors.providers.wecom.description",
    icon="wecom",
    capabilities=("sso", "directory", "bot"),
    fields=(
        ConnectorFieldSchema(
            key="corp_id",
            field_type="text",
            label_key="connectors.fields.wecomCorpId",
            required=True,
            placeholder_key="connectors.fields.wecomCorpIdPlaceholder",
        ),
        ConnectorFieldSchema(
            key="agent_id",
            field_type="text",
            label_key="connectors.fields.wecomAgentId",
            required=True,
            placeholder_key="connectors.fields.wecomAgentIdPlaceholder",
        ),
        ConnectorFieldSchema(
            key="corp_secret",
            field_type="secret",
            label_key="connectors.fields.wecomCorpSecret",
            required=True,
            placeholder_key="connectors.fields.appSecretPlaceholder",
        ),
        ConnectorFieldSchema(
            key="contact_secret",
            field_type="secret",
            label_key="connectors.fields.wecomContactSecret",
            required=False,
            placeholder_key="connectors.fields.wecomContactSecretPlaceholder",
            help_key="connectors.fields.wecomContactSecretHelp",
        ),
        ConnectorFieldSchema(
            key="aibot_id",
            field_type="text",
            label_key="connectors.fields.wecomAiBotId",
            required=False,
            placeholder_key="connectors.fields.wecomAiBotIdPlaceholder",
            help_key="connectors.fields.wecomAiBotHelp",
        ),
        ConnectorFieldSchema(
            key="aibot_secret",
            field_type="secret",
            label_key="connectors.fields.wecomAiBotSecret",
            required=False,
            placeholder_key="connectors.fields.appSecretPlaceholder",
            help_key="connectors.fields.wecomAiBotHelp",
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


def _normalize_wecom_root(raw_root: str) -> str:
    cleaned = str(raw_root or "").strip()
    if not cleaned or cleaned == "0":
        return "1"
    return cleaned


def _parse_wecom_department(raw: dict[str, Any], *, root_dept_id: str) -> ExternalDepartmentRecord | None:
    ext_id = str(raw.get("id") or "").strip()
    if not ext_id or ext_id in ("0", "1", root_dept_id):
        return None
    parent_id = str(raw.get("parentid") or "").strip()
    if parent_id in ("0", "1", root_dept_id):
        parent_id = ""
    leaders = [str(u).strip() for u in list(raw.get("department_leader") or []) if str(u).strip()]
    try:
        order = int(raw.get("order") or 0)
    except (TypeError, ValueError):
        order = 0
    return ExternalDepartmentRecord(
        external_id=ext_id,
        name=str(raw.get("name") or raw.get("name_en") or f"Dept-{ext_id}").strip(),
        parent_external_id=parent_id,
        leader_external_user_ids=tuple(dict.fromkeys(leaders)),
        order=order,
        active=True,
    )


def _extract_wecom_employee_no(raw: dict[str, Any]) -> str:
    extattr = raw.get("extattr") if isinstance(raw.get("extattr"), dict) else {}
    for attr in list(extattr.get("attrs") or []):
        if not isinstance(attr, dict):
            continue
        attr_name = str(attr.get("name") or "").strip().lower()
        if attr_name in ("employee_no", "employeeno", "job_number", "work_no", "emp_no"):
            val = str(attr.get("value") or (attr.get("text") or {}).get("value") or "").strip()
            if val:
                return val
    return ""


def _parse_wecom_user(raw: dict[str, Any], *, root_dept_id: str) -> ExternalUserRecord | None:
    userid = str(raw.get("userid") or "").strip()
    if not userid:
        return None
    raw_depts = [str(d).strip() for d in list(raw.get("department") or []) if str(d).strip()]
    dept_ids = ["0" if d in ("1", root_dept_id) else d for d in raw_depts]
    main_dept_raw = str(raw.get("main_department") or "").strip()
    if main_dept_raw in ("1", root_dept_id):
        primary_dept = "0"
    elif main_dept_raw:
        primary_dept = main_dept_raw
    else:
        primary_dept = dept_ids[0] if dept_ids else "0"

    leader_flags = list(raw.get("is_leader_in_dept") or [])
    leader_depts: list[str] = []
    for idx, raw_d in enumerate(raw_depts):
        if idx < len(leader_flags) and int(leader_flags[idx] or 0) == 1 and raw_d not in ("1", root_dept_id):
            leader_depts.append(raw_d)
    if not leader_depts and int(raw.get("isleader") or 0) == 1 and primary_dept != "0":
        leader_depts.append(primary_dept)

    status_code = int(raw.get("status") or 1)
    enable_flag = int(raw.get("enable", 1))
    is_active = enable_flag != 0 and status_code not in (2, 5)
    email = str(raw.get("biz_mail") or raw.get("email") or "").strip()

    return ExternalUserRecord(
        provider_user_id=userid,
        name=str(raw.get("name") or raw.get("alias") or userid).strip(),
        external_user_id=userid,
        open_id=str(raw.get("open_userid") or userid).strip(),
        union_id="",
        employee_no=_extract_wecom_employee_no(raw),
        mobile=str(raw.get("mobile") or "").strip(),
        email=email,
        avatar=str(raw.get("avatar") or raw.get("thumb_avatar") or "").strip(),
        department_external_ids=tuple(dict.fromkeys(dept_ids)),
        primary_department_external_id=primary_dept,
        leader_of_department_external_ids=tuple(dict.fromkeys(leader_depts)),
        active=is_active,
    )


class WeComConnectorAdapter:
    definition = WECOM_DEFINITION

    def _client(self, config: dict[str, Any], secrets: dict[str, str]) -> WeComAdminClient:
        corp_id = str(config.get("corp_id") or "").strip()
        corp_secret = str(secrets.get("corp_secret") or "").strip()
        contact_secret = str(secrets.get("contact_secret") or "").strip()
        if not corp_id or not corp_secret:
            raise ValueError("WeCom Corp ID and App Secret are required")
        return WeComAdminClient(corp_id=corp_id, corp_secret=corp_secret, contact_secret=contact_secret)

    async def test_connection(self, config: dict[str, Any], secrets: dict[str, str]) -> ConnectionTestResult:
        agent_id = str(config.get("agent_id") or "").strip()
        try:
            client = self._client(config, secrets)
            await client.get_app_access_token(force_refresh=True)
            agent_info = await client.get_agent_info(agent_id) if agent_id else {}
        except WeComApiError as exc:
            return ConnectionTestResult(
                ok=False,
                summary_code="invalid_credentials",
                details={"wecomCode": exc.code, "message": exc.wecom_message},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, summary_code="network_error", details={"message": str(exc)})

        details: dict[str, Any] = {
            "tokenVerified": True,
            "agentName": str(agent_info.get("name") or ""),
        }
        aibot_id = str(config.get("aibot_id") or "").strip()
        aibot_secret = str(secrets.get("aibot_secret") or "").strip()
        if aibot_id and aibot_secret:
            try:
                await probe_wecom_aibot_ws(aibot_id, aibot_secret)
                details["botAvailable"] = True
                details["botName"] = f"{details['agentName'] or 'WeCom'} / AI Bot ({aibot_id})"
            except Exception as exc:
                details["botAvailable"] = False
                details["botMessage"] = str(exc)
        else:
            agent_closed = int(agent_info.get("close") or 0) == 1
            details["botAvailable"] = not agent_closed and bool(agent_id)
            details["botName"] = str(agent_info.get("name") or f"Agent {agent_id}")

        try:
            depts = await client.list_departments("1")
            details["contactAvailable"] = True
            details["contactScopeDepartments"] = len(depts)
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
        agent_id = str(config.get("agent_id") or "").strip()
        raw_root = str(directory_settings.get("root_external_dept_id") or "0").strip() or "0"
        root_dept_id = _normalize_wecom_root(raw_root)

        dept_map: dict[str, ExternalDepartmentRecord] = {}
        raw_users_by_id: dict[str, dict[str, Any]] = {}
        warnings: list[str] = []
        seed_depts: list[str] = [root_dept_id]
        explicit_user_ids: list[str] = []
        full_scope = True

        try:
            raw_depts = await client.list_departments(root_dept_id)
            for item in raw_depts:
                d_id = str(item.get("id") or "").strip()
                if d_id:
                    seed_depts.append(d_id)
                parsed = _parse_wecom_department(item, root_dept_id=root_dept_id)
                if parsed:
                    dept_map[parsed.external_id] = parsed
        except WeComApiError as exc:
            warnings.append(f"Departments: {exc.wecom_message}")
            if agent_id:
                try:
                    agent_info = await client.get_agent_info(agent_id)
                    allow_partys = (agent_info.get("allow_partys") or {}).get("partyid") or []
                    allow_users = (agent_info.get("allow_userinfos") or {}).get("user") or []
                    seed_depts.extend(str(p).strip() for p in allow_partys if str(p).strip())
                    explicit_user_ids.extend(
                        str(u.get("userid") or "").strip()
                        for u in allow_users
                        if isinstance(u, dict) and str(u.get("userid") or "").strip()
                    )
                except WeComApiError:
                    raise exc
            else:
                raise exc

        for d_id in dict.fromkeys(seed_depts):
            try:
                batch = await client.list_department_users(d_id)
                for user_raw in batch:
                    uid = str(user_raw.get("userid") or "").strip()
                    if uid:
                        prev = raw_users_by_id.get(uid)
                        if prev is not None:
                            merged_depts = list(
                                dict.fromkeys([*(prev.get("department") or []), *(user_raw.get("department") or [])])
                            )
                            user_raw = {**prev, **user_raw, "department": merged_depts}
                        raw_users_by_id[uid] = user_raw
            except WeComApiError as exc:
                if d_id != "1":
                    full_scope = False
                    warnings.append(f"Users in {d_id}: {exc.wecom_message}")

        if agent_id and not raw_users_by_id and not explicit_user_ids:
            try:
                agent_info = await client.get_agent_info(agent_id)
                allow_users = (agent_info.get("allow_userinfos") or {}).get("user") or []
                explicit_user_ids.extend(
                    str(u.get("userid") or "").strip()
                    for u in allow_users
                    if isinstance(u, dict) and str(u.get("userid") or "").strip()
                )
            except WeComApiError:
                pass

        for uid in dict.fromkeys(explicit_user_ids):
            if uid in raw_users_by_id:
                continue
            try:
                user_raw = await client.get_user(uid)
                if user_raw.get("userid"):
                    raw_users_by_id[str(user_raw["userid"]).strip()] = user_raw
            except WeComApiError as exc:
                full_scope = False
                warnings.append(f"User {uid}: {exc.wecom_message}")

        users = [
            parsed
            for raw in raw_users_by_id.values()
            if (parsed := _parse_wecom_user(raw, root_dept_id=root_dept_id)) is not None
        ]
        return DirectorySnapshot(
            departments=list(dept_map.values()),
            users=users,
            full_scope=full_scope,
            warnings=warnings,
        )
