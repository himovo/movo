import asyncio
import os
import uuid

import pytest
from fastapi import HTTPException
from motor.motor_asyncio import AsyncIOMotorClient

from app.api.routes import skill_tags as api


def test_tenant_catalog(monkeypatch):
    async def run():
        client = AsyncIOMotorClient(os.getenv("MOVO_TEST_MONGODB_URI", "mongodb://127.0.0.1:27017"))
        db = client[f"test_skill_tags_{uuid.uuid4().hex}"]
        monkeypatch.setattr(api, "get_db", lambda: db)
        admin = {"role_name": "admin", "main_id": "a"}
        viewer = {"main_id": "a", "_limits": {"skills": ["one"]}}
        tags = [
            {"id": "x", "name": " Sales ", "skillIds": ["one", "two", "two"]},
            {"id": "y", "name": "Support", "skillIds": ["two"]},
        ]

        async def save(rev, entries, user=admin):
            return await api.save_tags(api.Catalog(revision=rev, tags=entries), user)

        try:
            await db.skills.insert_many([{"_id": key, "main_id": "a"} for key in ("one", "two")])
            await db.skills.insert_one({"_id": "other", "main_id": "b"})
            assert (await api.read_tags(admin))["revision"] == 0
            first = await save(0, tags)
            assert first["tags"][0] == {"id": "x", "name": "Sales", "skillIds": ["one", "two"]}
            assert (await api.read_tags(viewer))["tags"] == [{"id": "x", "name": "Sales", "skillIds": ["one"]}]
            assert not (await api.read_tags({**admin, "main_id": "b"}))["tags"]
            for rev, entries, user, status in [
                (0, [], admin, 409), (1, [], viewer, 403),
                (1, [tags[0], {**tags[1], "name": "sales"}], admin, 422),
                (1, [{**tags[0], "skillIds": ["other"]}], admin, 409),
            ]:
                with pytest.raises(HTTPException) as error:
                    await save(rev, entries, user)
                assert error.value.status_code == status
            assert await api.read_tags(admin) == first
            await save(1, list(reversed(tags)))
            assert (await api.read_tags(admin))["tags"][0]["id"] == "y"
            await db.skills.delete_one({"_id": "two"})
            assert (await api.read_tags(admin))["tags"][0]["skillIds"] == []
            await save(2, [])
            async def mutate(op, revision, **body):
                return await api.change_tags(op, api.Change(revision=revision, **body), admin)

            created = await mutate("create", 3, name="Sales", color="green", skills=["one"])
            key = created["tags"][0]["id"]
            other = (await mutate("create", 4, name="Finance"))["tags"][0]["id"]
            await mutate("order", 5, ids=[key, other])
            await mutate("edit", 6, ids=[key], name="Regional", color="rose")
            await mutate("assign", 7, ids=[other], skills=["one"], add=[other])
            linked = (await api.read_tags(admin))["tags"]
            assert linked[0]["color"] == "rose"
            assert [row["skillIds"] for row in linked] == [["one"], ["one"]]
            await mutate("assign", 8, ids=[key], skills=["one"], remove=[key])
            assert [row["skillIds"] for row in (await api.read_tags(admin))["tags"]] == [[], ["one"]]
            await mutate("members", 9, ids=[key], add=["one"])
            with pytest.raises(HTTPException) as conflict:
                await mutate("delete", 9, ids=[key])
            assert conflict.value.status_code == 409
            with pytest.raises(HTTPException):
                await mutate("members", 10, ids=[key], add=["other"])
            with pytest.raises(HTTPException):
                await mutate("order", 10, ids=[key])
            await mutate("delete", 10, ids=[key])
            remaining = (await api.read_tags(admin))["tags"]
            assert len(remaining) == 1 and remaining[0]["id"] == other and remaining[0]["skillIds"] == ["one"]
            standalone = await api.change_tags("create", api.Change(revision=0, name="New"), {**admin, "main_id": "b"})
            assert standalone["revision"] == 1 and standalone["tags"][0]["name"] == "New"
            assert await db.skills.count_documents({"main_id": "a"}) == 1
        finally:
            await client.drop_database(db.name)
            client.close()

    asyncio.run(run())
