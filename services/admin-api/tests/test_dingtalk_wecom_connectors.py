from __future__ import annotations

import pytest

mongomock = pytest.importorskip("mongomock")

from app.connectors import identity_merger, providers as _providers, repository, sync_engine  # noqa: F401
from app.connectors.contracts import ConnectorUpsertPayload, DirectorySettingsPayload, IdentityPolicyPayload
from app.connectors.providers.dingtalk_client import DingTalkApiError
from app.connectors.providers.dingtalk_provider import DingTalkConnectorAdapter
from app.connectors.providers.wecom_provider import WeComConnectorAdapter
from app.connectors.registry import connector_registry
from app.position_roles import repository as role_repo_module
from app.repositories import directory_repository
from test_identity_connectors import AsyncDatabase


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _patch_db(monkeypatch, db: AsyncDatabase) -> None:
    monkeypatch.setattr(repository, "get_db", lambda: db)
    monkeypatch.setattr(identity_merger, "get_db", lambda: db)
    monkeypatch.setattr(sync_engine, "get_db", lambda: db)
    monkeypatch.setattr(directory_repository, "get_db", lambda: db)
    monkeypatch.setattr(role_repo_module, "get_db", lambda: db)
    monkeypatch.setattr(repository, "encrypt_secret", lambda v: f"enc:{v}")
    monkeypatch.setattr(repository, "decrypt_secret", lambda v: v.removeprefix("enc:"))
    monkeypatch.setattr(repository, "mask_secret", lambda v: "***")

    async def _no_limit(_main_id: str) -> None:
        return None

    monkeypatch.setattr(identity_merger, "assert_member_capacity", _no_limit)


def test_community_connector_catalog_includes_feishu_dingtalk_wecom_only():
    defs = {item.provider: item for item in connector_registry.list_definitions()}
    assert {"feishu", "dingtalk", "wecom"}.issubset(defs.keys())
    for key in ("oidc", "saml", "ldap", "cas", "scim"):
        assert key not in defs
    for key in ("feishu", "dingtalk", "wecom"):
        assert defs[key].category == "collaboration"
        assert set(defs[key].capabilities) == {"sso", "directory", "bot"}


@pytest.mark.anyio
async def test_dingtalk_directory_fetch_and_scoped_fallback(monkeypatch):
    adapter = DingTalkConnectorAdapter()

    class _FakeDingClient:
        async def list_sub_departments(self, dept_id: int | str):
            d = str(dept_id)
            if d == "1":
                return [{"dept_id": 100, "name": "Engineering", "parent_id": 1}]
            if d == "100":
                return [{"dept_id": 101, "name": "AI Core", "parent_id": 100}]
            return []

        async def get_department(self, dept_id: int | str):
            if str(dept_id) == "100":
                return {"dept_id": 100, "name": "Engineering", "parent_id": 1, "dept_manager_userid_list": ["staff_lead"]}
            return {"dept_id": int(dept_id), "name": "AI Core", "parent_id": 100}

        async def list_department_users(self, dept_id: int | str):
            d = str(dept_id)
            if d == "100":
                return [
                    {
                        "userid": "staff_lead",
                        "unionid": "union_lead",
                        "name": "Chen Yong",
                        "job_number": "EMP-1001",
                        "mobile": "13800138001",
                        "org_email": "chenyong@corp.com",
                        "dept_id_list": [100],
                        "leader_in_dept": [{"dept_id": 100, "leader": True}],
                        "active": True,
                    }
                ]
            if d == "101":
                return [
                    {
                        "userid": "staff_dev",
                        "unionid": "union_dev",
                        "name": "Zhang Yu",
                        "job_number": "EMP-1002",
                        "mobile": "13800138002",
                        "email": "zhangyu@corp.com",
                        "dept_id_list": [101],
                        "active": False,
                    }
                ]
            return []

    monkeypatch.setattr(adapter, "_client", lambda _c, _s: _FakeDingClient())
    snap = await adapter.fetch_directory(
        {"client_id": "ding_123"},
        {"client_secret": "sec_123"},
        {"root_external_dept_id": "0", "sync_department_leaders": True},
    )
    depts = {d.external_id: d for d in snap.departments}
    assert set(depts) == {"100", "101"}
    assert depts["100"].parent_external_id == ""
    assert depts["101"].parent_external_id == "100"
    assert depts["100"].leader_external_user_ids == ("staff_lead",)

    users = {u.provider_user_id: u for u in snap.users}
    assert users["staff_lead"].employee_no == "EMP-1001"
    assert users["staff_lead"].active is True
    assert users["staff_dev"].active is False

    class _ScopedDingClient(_FakeDingClient):
        async def list_sub_departments(self, dept_id: int | str):
            if str(dept_id) == "1":
                raise DingTalkApiError(50004, "department out of scope", "listsub")
            return []

        async def get_auth_scopes(self):
            return {"auth_org_scopes": {"authed_dept": [100], "authed_user": ["staff_only"]}}

        async def get_user(self, userid: str):
            return {"userid": userid, "name": "Scoped Member", "dept_id_list": [100], "active": True}

    monkeypatch.setattr(adapter, "_client", lambda _c, _s: _ScopedDingClient())
    scoped_snap = await adapter.fetch_directory({"client_id": "d"}, {"client_secret": "s"}, {"root_external_dept_id": "0"})
    assert [d.external_id for d in scoped_snap.departments] == ["100"]
    assert {"staff_lead", "staff_only"}.issubset({u.provider_user_id for u in scoped_snap.users})


@pytest.mark.anyio
async def test_multi_platform_sync_merges_dingtalk_and_wecom_into_same_employee(monkeypatch):
    db = AsyncDatabase()
    _patch_db(monkeypatch, db)

    dt_adapter = DingTalkConnectorAdapter()
    wc_adapter = WeComConnectorAdapter()
    monkeypatch.setattr(connector_registry, "_adapters", {
        **connector_registry._adapters,
        "dingtalk": dt_adapter,
        "wecom": wc_adapter,
    })

    await repository.save_identity_policy(
        "tenant_m",
        IdentityPolicyPayload(mergeMatchOrder=["employee_no", "mobile", "email"], autoLinkOnMatch=True),
    )

    dt_doc = await repository.save_connector(
        "tenant_m",
        dt_adapter.definition,
        ConnectorUpsertPayload(
            provider="dingtalk",
            name="DingTalk",
            config={"client_id": "dt_app", "corp_id": "ding_corp"},
            secrets={"client_secret": "dt_sec"},
            directory=DirectorySettingsPayload(enabled=True),
        ),
    )
    wc_doc = await repository.save_connector(
        "tenant_m",
        wc_adapter.definition,
        ConnectorUpsertPayload(
            provider="wecom",
            name="WeCom",
            config={"corp_id": "ww_corp", "agent_id": "100002", "aibot_id": "aib_1"},
            secrets={"corp_secret": "wc_sec", "aibot_secret": "aib_sec"},
            directory=DirectorySettingsPayload(enabled=True),
        ),
    )

    class _FakeDt:
        async def list_sub_departments(self, dept_id):
            return [{"dept_id": 20, "name": "Product", "parent_id": 1}] if str(dept_id) == "1" else []

        async def get_department(self, dept_id):
            return {"dept_id": 20, "name": "Product", "parent_id": 1}

        async def list_department_users(self, dept_id):
            if str(dept_id) == "20":
                return [{
                    "userid": "dt_jack",
                    "name": "Jack Zheng",
                    "job_number": "EMP-7788",
                    "mobile": "13700137000",
                    "email": "jack@himovo.com",
                    "dept_id_list": [20],
                    "active": True,
                }]
            return []

    class _FakeWc:
        async def list_departments(self, root_id=""):
            return [
                {"id": 1, "name": "HQ", "parentid": 0, "order": 1},
                {"id": 30, "name": "Product WeCom", "parentid": 1, "order": 2},
            ]

        async def list_department_users(self, dept_id):
            if str(dept_id) == "30":
                return [{
                    "userid": "wc_jack",
                    "name": "Jack Zheng",
                    "mobile": "+8613700137000",
                    "biz_mail": "jack@himovo.com",
                    "department": [30],
                    "main_department": 30,
                    "is_leader_in_dept": [1],
                    "status": 1,
                    "extattr": {"attrs": [{"name": "employee_no", "value": "EMP-7788"}]},
                }]
            return []

    monkeypatch.setattr(dt_adapter, "_client", lambda _c, _s: _FakeDt())
    monkeypatch.setattr(wc_adapter, "_client", lambda _c, _s: _FakeWc())

    r1 = await sync_engine.run_directory_sync("tenant_m", str(dt_doc["_id"]))
    assert r1["stats"]["usersCreated"] == 1
    r2 = await sync_engine.run_directory_sync("tenant_m", str(wc_doc["_id"]))
    assert r2["stats"]["usersCreated"] == 0
    assert r2["stats"]["usersLinked"] == 1

    assert db.raw.end_users.count_documents({"main_id": "tenant_m"}) == 1
    identities = list(db.raw.user_identities.find({"main_id": "tenant_m", "bind_status": "bound"}))
    assert {row["provider"] for row in identities} == {"dingtalk", "wecom"}
