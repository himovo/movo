from unittest.mock import AsyncMock

from app.api.endpoints import skills as api
from app.services import org_skill_adapter, skill_business_tags


def test_visible_catalog_and_filtered_pages(real_mongo_db, monkeypatch):
    db = real_mongo_db.db
    for module in (org_skill_adapter, skill_business_tags):
        monkeypatch.setattr(module, "get_db", lambda: db)
    monkeypatch.setattr(api, "attach_environment_status", AsyncMock())
    monkeypatch.setattr(api.user_skill_service, "list_skills", AsyncMock(return_value=[{"id": "mine"}]))
    monkeypatch.setattr(api, "filter_allowed_resource_ids", AsyncMock(
        return_value={"org_skill:one", "org_skill:two", "org_skill:off", "org_skill:three"},
    ))

    async def page(**kwargs):
        params = dict(user_id="member", main_id="tenant", main_id_snake=None,
                      scope="organization", keyword="", cursor=None, limit=1)
        return (await api.list_selectable_skills(**{**params, **kwargs})).data

    async def run():
        await db.skills.insert_many([
            {"_id": key, "main_id": "tenant", "name": f"Report {key}", "type": "ordinary",
             "enabled": key != "off", "skill_markdown": "# Report", "updated_at": i}
            for i, key in enumerate(["one", "two", "three", "off", "secret"])
        ])
        await db.skill_business_tags.insert_one({"_id": "tenant", "tags": [
            {"id": "hidden", "name": "Hidden", "skillIds": ["secret", "off"]},
            {"id": "a", "name": "Sales", "skillIds": ["one", "two", "secret"]},
            {"id": "b", "name": "Ops", "skillIds": ["two"]},
        ]})
        first = await page(tagId="a", skillType="ordinary", keyword="report")
        checked = api.attach_environment_status.await_args.args[0]
        assert [row["id"] for row in checked] == ["org_skill:two"]
        assert first["businessTags"] == [{"id": "a", "name": "Sales"}, {"id": "b", "name": "Ops"}]
        assert first["items"][0]["id"] == "org_skill:two"
        assert first["items"][0]["businessTags"] == first["businessTags"]
        assert first["hasMore"]
        second = await page(tagId="a", cursor=first["nextCursor"])
        assert second["items"][0]["id"] == "org_skill:one"
        assert not second["hasMore"]
        assert not (await page(cursor="9" * 30))["items"]
        union = await page(tagId="hidden,b,a", limit=50)
        assert [item["id"] for item in union["items"]] == ["org_skill:two", "org_skill:one"]
        assert not (await page(tagId="hidden"))["items"]
        assert not (await page(tagId="b", keyword="one"))["items"]
        assert not (await page(tagId="a", skillType="workflow"))["items"]
        assert not (await page(scope="user"))["businessTags"]
        assert not (await page(scope="user", tagId="a"))["items"]

    real_mongo_db.run(run())
