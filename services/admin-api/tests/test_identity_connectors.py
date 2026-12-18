from __future__ import annotations

from typing import Any

import pytest

mongomock = pytest.importorskip("mongomock")

from app.connectors import providers as _providers  # noqa: F401
from app.connectors.contracts import (
    ConnectorUpsertPayload,
    DirectorySettingsPayload,
    DirectorySnapshot,
    ExternalDepartmentRecord,
    ExternalUserRecord,
    IdentityPolicyPayload,
)
from app.connectors.providers.feishu_client import FeishuApiError
from app.connectors.providers.feishu_provider import FeishuConnectorAdapter
from app.connectors.registry import connector_registry
from app.connectors import identity_merger, repository, sync_engine
from app.position_roles import repository as role_repo_module
from app.repositories import directory_repository


class _AsyncCursor:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = list(rows)

    def sort(self, key_or_list: Any, direction: int = 1) -> "_AsyncCursor":
        if isinstance(key_or_list, list):
            for k, d in reversed(key_or_list):
                self._rows.sort(key=lambda r: r.get(k) or 0, reverse=(d < 0))
        else:
            self._rows.sort(key=lambda r: r.get(key_or_list) or 0, reverse=(direction < 0))
        return self

    def limit(self, n: int) -> "_AsyncCursor":
        self._rows = self._rows[:n]
        return self

    async def to_list(self, length: int = 1000) -> list[dict[str, Any]]:
        return self._rows[:length]


class _AsyncCol:
    def __init__(self, col: Any) -> None:
        self._col = col

    async def find_one(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.find_one(*args, **kwargs)

    def find(self, *args: Any, **kwargs: Any) -> _AsyncCursor:
        return _AsyncCursor(list(self._col.find(*args, **kwargs)))

    async def insert_one(self, doc: dict[str, Any]) -> Any:
        return self._col.insert_one(doc)

    async def insert_many(self, docs: list[dict[str, Any]]) -> Any:
        return self._col.insert_many(docs)

    async def update_one(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.update_one(*args, **kwargs)

    async def update_many(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.update_many(*args, **kwargs)

    async def delete_one(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.delete_one(*args, **kwargs)

    async def delete_many(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.delete_many(*args, **kwargs)

    async def count_documents(self, query: dict[str, Any]) -> int:
        return self._col.count_documents(query)


class AsyncDatabase:
    def __init__(self) -> None:
        self.raw = mongomock.MongoClient().admin_connectors

    def __getattr__(self, name: str) -> _AsyncCol:
        return _AsyncCol(self.raw[name])

    def __getitem__(self, name: str) -> _AsyncCol:
        return _AsyncCol(self.raw[name])


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _patch_admin_db(monkeypatch, db: AsyncDatabase) -> None:
    monkeypatch.setattr(repository, "get_db", lambda: db)
    monkeypatch.setattr(identity_merger, "get_db", lambda: db)
    monkeypatch.setattr(sync_engine, "get_db", lambda: db)
    monkeypatch.setattr(directory_repository, "get_db", lambda: db)
    monkeypatch.setattr(role_repo_module, "get_db", lambda: db)

    async def _no_limit(_main_id: str) -> None:
        return None

    monkeypatch.setattr(identity_merger, "assert_member_capacity", _no_limit)


@pytest.mark.anyio
async def test_connector_crud_preserves_encrypted_secrets_on_update(monkeypatch):
    db = AsyncDatabase()
    _patch_admin_db(monkeypatch, db)
    monkeypatch.setattr(repository, "encrypt_secret", lambda v: f"enc:{v}")
    monkeypatch.setattr(repository, "decrypt_secret", lambda v: v.removeprefix("enc:"))
    monkeypatch.setattr(repository, "mask_secret", lambda v: f"{v[:3]}***")

    feishu_def = connector_registry.require("feishu").definition
    assert set(feishu_def.capabilities) == {"sso", "directory", "bot"}

    created = await repository.save_connector(
        "tenant_1",
        feishu_def,
        ConnectorUpsertPayload(
            provider="feishu",
            name="Feishu HQ",
            config={"domain": "https://open.feishu.cn", "app_id": "cli_abc123"},
            secrets={"app_secret": "sec_initial_999"},
        ),
    )
    cid = str(created["_id"])
    assert repository.decrypt_connector_secrets(created)["app_secret"] == "sec_initial_999"

    updated = await repository.save_connector(
        "tenant_1",
        feishu_def,
        ConnectorUpsertPayload(
            provider="feishu",
            name="Feishu HQ Renamed",
            config={"domain": "https://open.feishu.cn", "app_id": "cli_abc123"},
            secrets={},
        ),
        connector_id=cid,
    )
    assert updated["name"] == "Feishu HQ Renamed"
    assert repository.decrypt_connector_secrets(updated)["app_secret"] == "sec_initial_999"
    serialized = repository.serialize_connector(updated, feishu_def, "http://123.57.234.25:3002")
    assert serialized["secretState"]["app_secret"]["configured"] is True
    assert serialized["urls"]["workbenchUrl"] == f"http://123.57.234.25:3002/?sso_connector={cid}&tenant=tenant_1"


@pytest.mark.anyio
async def test_directory_sync_merges_existing_users_builds_tree_and_revokes_departed(monkeypatch):
    db = AsyncDatabase()
    _patch_admin_db(monkeypatch, db)
    monkeypatch.setattr(repository, "encrypt_secret", lambda v: f"enc:{v}")
    monkeypatch.setattr(repository, "decrypt_secret", lambda v: v.removeprefix("enc:"))
    monkeypatch.setattr(repository, "mask_secret", lambda v: "***")

    existing_inserted = db.raw.end_users.insert_one(
        {
            "main_id": "tenant_1",
            "name": "Li Ming",
            "mobile": "13800138000",
            "email": "liming@example.com",
            "employee_no": "EMP-0821",
            "status": "active",
            "source": "local",
            "password_hash": "",
        }
    )
    existing_uid = str(existing_inserted.inserted_id)

    feishu_adapter = connector_registry.require("feishu")
    saved = await repository.save_connector(
        "tenant_1",
        feishu_adapter.definition,
        ConnectorUpsertPayload(
            provider="feishu",
            name="Feishu HQ",
            config={"domain": "https://open.feishu.cn", "app_id": "cli_hq"},
            secrets={"app_secret": "sec_hq"},
            directory=DirectorySettingsPayload(enabled=True, deactivateMissingUsers=True, syncDepartmentLeaders=True),
        ),
    )
    cid = str(saved["_id"])
    await repository.save_identity_policy(
        "tenant_1",
        IdentityPolicyPayload(mergeMatchOrder=["employee_no", "mobile", "email"], autoLinkOnMatch=True),
    )

    first_snapshot = DirectorySnapshot(
        departments=[
            ExternalDepartmentRecord(external_id="od_sub", name="AI Platform", parent_external_id="od_rd", order=2),
            ExternalDepartmentRecord(
                external_id="od_rd",
                name="R&D Center",
                parent_external_id="",
                leader_external_user_ids=("ou_liming",),
                order=1,
            ),
        ],
        users=[
            ExternalUserRecord(
                provider_user_id="ou_liming",
                open_id="ou_liming",
                external_user_id="u_liming",
                union_id="on_liming",
                name="Li Ming",
                employee_no="EMP-0821",
                mobile="+86 138-0013-8000",
                email="liming@example.com",
                department_external_ids=("od_sub",),
                primary_department_external_id="od_sub",
            ),
            ExternalUserRecord(
                provider_user_id="ou_newbie",
                open_id="ou_newbie",
                external_user_id="u_newbie",
                name="Zhang San",
                mobile="+8613900139000",
                email="zhangsan@example.com",
                department_external_ids=("od_rd",),
                primary_department_external_id="od_rd",
            ),
        ],
        full_scope=True,
    )

    async def _fake_fetch_1(_cfg, _sec, _dir):
        return first_snapshot

    monkeypatch.setattr(feishu_adapter, "fetch_directory", _fake_fetch_1)
    run1 = await sync_engine.run_directory_sync("tenant_1", cid)
    assert run1["stats"]["departmentsCreated"] == 2
    assert run1["stats"]["usersLinked"] == 1
    assert run1["stats"]["usersCreated"] == 1
    assert db.raw.end_users.count_documents({"main_id": "tenant_1"}) == 2

    rd_dept = db.raw.org_units.find_one({"main_id": "tenant_1", "source_dept_id": "od_rd"})
    sub_dept = db.raw.org_units.find_one({"main_id": "tenant_1", "source_dept_id": "od_sub"})
    assert rd_dept is not None and sub_dept is not None
    assert sub_dept["parent_id"] == str(rd_dept["_id"])
    assert rd_dept["leader_user_ids"] == [existing_uid]

    zhang = db.raw.end_users.find_one({"main_id": "tenant_1", "mobile": "13900139000"})
    assert zhang is not None
    zhang_uid = str(zhang["_id"])
    db.raw.end_user_sessions.insert_one(
        {"main_id": "tenant_1", "user_id": zhang_uid, "token_id": "tok_1", "status": "active"}
    )

    second_snapshot = DirectorySnapshot(
        departments=first_snapshot.departments,
        users=[first_snapshot.users[0]],
        full_scope=True,
    )

    async def _fake_fetch_2(_cfg, _sec, _dir):
        return second_snapshot

    monkeypatch.setattr(feishu_adapter, "fetch_directory", _fake_fetch_2)
    run2 = await sync_engine.run_directory_sync("tenant_1", cid)
    assert run2["stats"]["usersDeactivated"] == 1
    assert run2["stats"]["sessionsRevoked"] == 1
    assert db.raw.end_users.find_one({"_id": zhang["_id"]})["status"] == "disabled"
    assert db.raw.end_user_sessions.find_one({"token_id": "tok_1"})["status"] == "revoked"


@pytest.mark.anyio
async def test_feishu_partial_contact_scope_fallback_when_root_unauthorized(monkeypatch):
    adapter = FeishuConnectorAdapter()

    class _FakeFeishuClient:
        async def list_child_departments(self, parent_id: str, *, fetch_child: bool = True):
            if parent_id == "0":
                raise FeishuApiError(40004, "no dept authority error", "departments/0/children")
            return []

        async def get_contact_scopes(self):
            return {"department_ids": ["od_authorized"], "user_ids": ["ou_direct"]}

        async def get_department(self, dept_id: str):
            return {"open_department_id": dept_id, "name": "Pilot Dept", "parent_department_id": "0"}

        async def list_department_users(self, dept_id: str):
            return [{"open_id": "ou_dept_member", "name": "Dept Member", "department_ids": [dept_id]}]

        async def get_user(self, open_id: str):
            return {"open_id": open_id, "name": "Scoped User", "department_ids": []}

    monkeypatch.setattr(adapter, "_client", lambda _cfg, _sec: _FakeFeishuClient())
    snapshot = await adapter.fetch_directory({"app_id": "cli_x"}, {"app_secret": "sec_x"}, {"root_external_dept_id": "0"})
    assert [d.external_id for d in snapshot.departments] == ["od_authorized"]
    assert {u.open_id for u in snapshot.users} == {"ou_dept_member", "ou_direct"}
