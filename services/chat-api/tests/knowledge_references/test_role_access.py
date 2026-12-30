"""Runtime tool publication and reference admission share the live role grant."""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.dsh_runtime.profile.tools import ToolProfileCompiler
from app.enterprise_capabilities.runtime import InternalCapabilityCatalog
from app.governance import position_policy
from app.knowledge_references import access, admission, search


def test_role_change_applies_to_existing_references_and_new_profiles(real_mongo_db, monkeypatch):
    db = real_mongo_db.db
    for module in (position_policy, access, search):
        monkeypatch.setattr(module, "get_db", lambda: db)
    compiler = ToolProfileCompiler(
        SimpleNamespace(list_enabled=AsyncMock(return_value=[])),
        InternalCapabilityCatalog(), position_policy.MongoEmployeePolicyResolver(),
    )
    scope = {"main_id": "tenant", "user_id": "reader"}
    refs = [{"kind": "directory", "scope": "organization", "source_id": "dir"}]

    async def published():
        tools = await compiler.compile(tenant_id="tenant", user_id="reader")
        return {row.name for row in tools if row.name.startswith("knowledge_")}

    async def scenario():
        await db.end_user_position_roles.insert_one({**scope, "role_id": "role"})
        await db.position_roles.insert_one({"_id": "role", "main_id": "tenant", "status": "active",
                                            "capabilities": {"internal_knowledge": False}})
        await db.knowledge_directories.insert_one({"_id": "dir", "main_id": "tenant", "name": "Reports"})
        await db.knowledge_documents.insert_one({"_id": "doc", "main_id": "tenant", "scope": "organization",
                                                 "knowledge_base_id": "dir", "name": "Quarterly"})
        assert not await published()
        with pytest.raises(PermissionError):
            await admission.admit_references(refs, **scope)
        await db.position_roles.update_one({"_id": "role"}, {"$set": {"capabilities.internal_knowledge": True}})
        assert {"knowledge_browse", "knowledge_search", "knowledge_read_document"} <= await published()
        assert (await admission.admit_references(refs, **scope))[0]["source_id"] == "dir"
        await db.position_roles.update_one({"_id": "role"}, {"$set": {"capabilities.internal_knowledge": False}})
        with pytest.raises(PermissionError):
            await admission.admit_references(refs, **scope)
        assert not await published()

    real_mongo_db.run(scenario())
