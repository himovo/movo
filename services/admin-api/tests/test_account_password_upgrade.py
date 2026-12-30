"""Run with MOVO_TEST_MONGODB_URI pointing to an isolated MongoDB."""
import os
from uuid import uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from motor.motor_asyncio import AsyncIOMotorClient

from app.api.routes import auth, organizations
from app.core import db
from app.repositories.org_user_repository import create_account


@pytest.mark.asyncio
async def test_legacy_account_reset(monkeypatch):
    uri = os.getenv("MOVO_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("Requires isolated MongoDB")
    client = AsyncIOMotorClient(uri)
    database = client["reset_test_" + uuid4().hex]
    monkeypatch.setattr(db, "_db", database)
    app = FastAPI()
    app.include_router(auth.router, prefix="/api/auth")
    app.include_router(organizations.router, prefix="/api/organizations")
    try:
        await exercise(app, database)
    finally:
        await client.drop_database(database.name)
        client.close()


async def exercise(app, database):
    old, new = uuid4().hex, uuid4().hex
    base = dict(main_id="tenant", display_name="test", role_name="admin", group_code="system_admin", password=old)
    await database.admin_account_groups.insert_one(dict(main_id="tenant", code="system_admin", name="System"))
    owner = await create_account(dict(base, username="owner", is_protected=True))
    target = await create_account(dict(base, username="legacy"))
    other = await create_account(dict(base, username="other", main_id="other"))
    path = "/api/organizations/accounts/" + str(target["_id"])
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        async def login(name, password):
            return await api.post("/api/auth/login", json=dict(username=name, password=password))

        async def headers(name, password):
            response = await login(name, password)
            assert response.status_code == 200
            return {"Authorization": "Bearer " + response.json()["token"]}

        admin = await headers("owner", old)
        legacy = await headers("legacy", old)
        profile = await api.get("/api/auth/me", headers=admin)
        assert profile.json()["isProtected"] is True
        assert (await api.get("/api/auth/permissions?page=dashboard", headers=legacy)).status_code == 200
        body = dict(displayName="legacy", groupCode="system_admin", roleName="admin")
        assert (await api.put(path, headers=admin, json=body)).status_code == 200
        assert (await login("legacy", old)).status_code == 200
        change = dict(newPassword=new)
        for row, actor in [(owner, admin), (target, legacy), (other, admin)]:
            url = "/api/organizations/accounts/" + str(row["_id"]) + "/password"
            assert (await api.put(url, headers=actor, json=change)).status_code in (403, 404)
        url = path + "/password"
        assert (await api.put(url, headers=admin, json=dict(newPassword="bad"))).status_code == 422
        assert (await api.get("/api/auth/me", headers=legacy)).status_code == 200
        assert (await api.put(url, headers=admin, json=change)).status_code == 200
        assert (await api.get("/api/auth/me", headers=legacy)).status_code == 401
        assert (await login("legacy", old)).status_code == 401
        fresh = await headers("legacy", new)
        assert (await api.get("/api/auth/me", headers=fresh)).status_code == 200
        saved = await database.admin_accounts.find_one({"_id": target["_id"]})
        assert saved["group_code"] == "system_admin" and "product_access" not in saved
