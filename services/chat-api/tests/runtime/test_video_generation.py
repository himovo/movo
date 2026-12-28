import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI

from app.api.endpoints import videos, documents
from app.api.principal import ApiPrincipal, require_api_principal
from app.core.config import get_settings
from app.enterprise_capabilities.runtime.adapters import build_default_registry
from app.enterprise_capabilities.runtime.catalog import InternalCapabilityCatalog
from app.governance import position_policy
from app.llm import configured_models, model_group_config
from app.services import media_usage
from app.services.videos import jobs, provider, worker


def config(protocol="dashscope"):
    return dict(main_id="tenant", id=str(ObjectId()), model_name="any-model", api_key="test",
                base_url="https://provider.test", media={
                    "video": dict(protocol=protocol, interval=3, timeout=600, firstFrame=True, maxDuration=20),
                    "videoRate": dict(currency="CNY", unit="second", input=0, output=1,
                                      tiers=[dict(resolution="720P", input=0.2, output=0.6)])})


def test_protocols():
    c = config()
    task = dict(prompt="wave", duration=5)
    method, url, kwargs = provider.request(c, task, (b"sample", "image/png"))
    assert url.endswith("/video-generation/video-synthesis")
    assert kwargs["headers"]["X-DashScope-Async"] == "enable"
    assert kwargs["json"]["input"]["media"][0]["type"] == "first_frame"
    assert kwargs["json"]["model"] == "any-model"
    with pytest.raises(ValueError):
        provider.request(c, dict(task, duration=99))
    c = config("openai")
    assert provider.request(c, task)[2]["files"]["seconds"] == (None, "5")
    assert provider.parse(c, dict(id="job", status="completed", seconds="4"))["source"].endswith("/job/content")
    c = config("custom")
    c["media"]["video"].update(promptField="text.prompt", submit="/create", taskPath="data.id",
                              statusPath="data.status", urlPath="videos.0.path", secondsPath="duration")
    assert provider.request(c, task)[2]["json"]["text"]["prompt"] == "wave"
    assert provider.parse(c, {"videos": [{"path": "https://provider.test/test.mp4"}]})["status"] == "saving"
    assert provider.parse(c, {"data": {"status": "failed"}})["status"] == "failed"


@pytest.mark.parametrize("unit,expected", [("image", 0.5), ("request", 0.2), ("tokens", 0.000005)])
def test_media_units(unit, expected):
    c = config()
    c["media"]["imageRate"] = dict(unit=unit, input=0.1, output=0.2, currency="USD")
    row = media_usage.usage_row(c, "image", "u", inputs=1, outputs=2, usage=dict(input_tokens=10, output_tokens=20))
    assert row["cost"] == expected


def test_submission_and_recovery(real_mongo_db, monkeypatch, tmp_path):
    db = real_mongo_db.db
    for module in (position_policy, videos, configured_models, jobs, model_group_config, media_usage):
        monkeypatch.setattr(module, "get_db", lambda: db)
    monkeypatch.setattr(configured_models, "decrypt_secret", lambda _: "test")
    for key, value in dict(STORAGE_BACKEND="local", LOCAL_STORAGE_PATH=str(tmp_path), FILE_PUBLIC_BASE_URL="",
                           FILE_PUBLIC_PATH_PREFIX="/askai-api/api/files").items():
        monkeypatch.setattr(get_settings(), key, value)
    c = config()
    app = FastAPI()
    app.include_router(videos.router)
    app.include_router(documents.router, prefix="/askai-api/api")
    app.dependency_overrides[require_api_principal] = lambda: ApiPrincipal("end_user", "tenant", "user")
    calls = []
    sample = b"\x00\x00\x00\x18ftypmp42" + b"x" * 100
    def upstream(req):
        calls.append(req.method)
        if req.method == "POST":
            assert json.loads(req.content)["model"] == "any-model"
            return httpx.Response(200, json={"output": {"task_id": "task", "task_status": "PENDING"}})
        if req.url.path.endswith("mp4"):
            assert "Authorization" not in req.headers
            return httpx.Response(200, content=sample)
        return httpx.Response(200, json={"output": {"task_status": "SUCCEEDED", "video_url": "https://provider.test/result.mp4"},
                                         "usage": {"SR": 720, "output_video_duration": 6, "input_video_duration": 2}})
    original = httpx.AsyncClient
    monkeypatch.setattr(worker, "httpx", SimpleNamespace(AsyncClient=lambda **kw: original(transport=httpx.MockTransport(upstream), **kw)))

    async def run():
        model = dict(c, _id=ObjectId(c["id"]), status="active", capabilities=["video_generation"])
        await db.admin_model_instances.insert_one(model)
        async with original(transport=httpx.ASGITransport(app=app), base_url="http://local") as client:
            available = await client.get("/videos/models")
            assert available.json()[0]["video"]["maxDuration"] == 20
            assert "api_key" not in available.text
            post = dict(model_id=c["id"], request_id="direct-key", prompt="waves", duration=5)
            for _ in range(2):
                assert (await client.post("/videos", data=post)).status_code == 200
            assert await db.video_tasks.count_documents({}) == 1
            await asyncio.gather(worker.step(db), worker.step(db))
            assert calls == ["POST"]
            await db.admin_model_instances.update_one({}, {"$set": {"media.videoRate.tiers": []}})
            await db.video_tasks.update_one({}, {"$set": {"due": worker.now()}})
            await worker.step(db)
            await worker.step(db)
            assert calls == ["POST", "GET", "GET"]
            record = await db.media_usage.find_one({})
            assert record["outputs"] == 6 and record["cost"] == 4
            res = (await client.get("/videos")).json()[0]
            assert res["status"] == "completed" and "source" not in res
            part = await client.get(res["url"], headers={"Range": "bytes=4-7"})
            assert part.status_code == 206 and part.content == b"ftyp"
            assert (await client.get(res["url"]+"a")).status_code in (403,422)
            app.dependency_overrides[require_api_principal] = lambda: ApiPrincipal("end_user", "other", "user")
            assert (await client.get("/videos")).json() == []
            assert (await client.post("/videos", data=post)).status_code == 400
            ctx = SimpleNamespace(tenant_id="tenant", user_id="user", conversation_id="chat", message_id="m")
            definition = next(d for d in InternalCapabilityCatalog().definitions() if d.tool_name == "generate_video")
            handler = build_default_registry().require(definition.capability_ref)
            for _ in range(2):
                await handler({"prompt": "night sky"}, ctx)
            assert await db.video_tasks.count_documents({"session": "chat"}) == 1
            await db.video_tasks.update_one({"session": "chat"}, {"$set": {"status": "submitting"}})
            await worker.step(db)
            assert (await db.video_tasks.find_one({"session": "chat"}))["status"] == "uncertain"
            assert calls.count("POST") == 1
            await db.position_role_migrations.insert_one({"main_id": "tenant", "status": "complete"})
            with pytest.raises(PermissionError):
                await handler({"prompt": "denied"}, ctx)
    real_mongo_db.run(run())


def test_video_preview_types_and_unknown_price():
    from app.services.chat_file_previews import preview_kind
    for name in ("test.mp4", "a.mov", "b.WEBM", "c.m4v"):
        assert preview_kind(name, "") == "video"
        assert preview_kind("display", name) == "video"
    assert media_usage.usage_row(config(), "video", "u", outputs=None)["cost"] is None


def test_image_count_and_tier_snapshot(real_mongo_db, monkeypatch):
    db = real_mongo_db.db
    monkeypatch.setattr(media_usage, "get_db", lambda: db)
    c = config()
    c["media"]["imageRate"] = dict(unit="image", currency="USD", input=0, output=1,
                                   tiers=[dict(resolution="1K", input=0.1, output=0.2)])
    data = {"request_id": "id", "output": {"choices": [{"message": {"content": [
        {"image": "a"}, {"image": "b"}, {"text": "other"}]}}]}}

    async def run():
        for _ in range(2):
            await media_usage.record_image(c, "u", data, "1024*1024", inputs=1)
        assert await db.media_usage.count_documents({}) == 1
        row = await db.media_usage.find_one({})
        assert row["cost"] == 0.5 and row["outputs"] == 2 and row["currency"] == "USD"
    real_mongo_db.run(run())
