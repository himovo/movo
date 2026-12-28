import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import FastAPI

from app.api.endpoints import videos
from app.api.principal import ApiPrincipal, require_api_principal
from app.services.videos import inputs, jobs, provider, worker


def model():
    return dict(id="a"*24, model_name="configured-model", base_url="https://provider.test",
                main_id="tenant", api_key="secret", media={
                    "videoRate": dict(currency="CNY", unit="second", input=1, output=2),
                    "video": dict(protocol="dashscope", operations=["reference", "edit", "extend"],
                                  ratio="16:9", duration=4, interval=5, timeout=600, maxDuration=45)})


@pytest.mark.parametrize("mode", ["edit", "reference", "extend"])
def test_source_payload(mode):
    c = model()
    task = dict(prompt="night", operation=mode)
    with pytest.raises(ValueError):
        provider.request(c, task)
    _, _, payload = provider.request(c, task, video_url="oss://private/clip")
    assert payload["headers"]["X-DashScope-OssResourceResolve"] == "enable"
    body = payload["json"]
    assert body["input"]["media"] == [{"type": "reference_video", "url": "oss://private/clip"}]
    assert body["parameters"] == dict(reference_task_type=mode, ratio="16:9" if mode == "reference" else "adaptive",
                                      duration=-1 if mode == "edit" else 4)
    c["media"]["video"].update(protocol="custom", submit="/edit", videoField="assets.video",
                                operationField="mode", promptField="input.text")
    payload = provider.request(c, task, video_url="https://cdn.test/file")[2]
    assert payload["json"]["assets"]["video"] == "https://cdn.test/file"
    assert payload["json"]["mode"] == mode
    assert payload["json"]["input"]["text"] == "night"
    assert "X-DashScope-OssResourceResolve" not in payload["headers"]


def test_upload_policy_guard(tmp_path):
    async def run():
        c = model()
        file = tmp_path / "clip.mp4"
        file.write_bytes(b"test")
        policy = dict(upload_host="https://private.oss-cn-beijing.aliyuncs.com", policy="policy",
                      upload_dir="media", signature="signature", oss_access_key_id="id", x_oss_object_acl="private")
        calls = []

        def upstream(request):
            calls.append(request.method)
            if request.method == "GET":
                assert request.url.params["model"] == c["model_name"]
                return httpx.Response(200, json={"data": policy})
            assert "authorization" not in request.headers
            assert b"video/mp4" in request.content
            return httpx.Response(200)

        async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
            assert (await inputs.upload(client, c, file, 4)).startswith("oss://media/")
            policy["upload_host"] = "https://bucket.aliyuncs.com.example.org"
            with pytest.raises(ValueError, match="invalid_upload_policy"):
                await inputs.upload(client, c, file, 4)
            with pytest.raises(ValueError, match="input_too_large"):
                await inputs.upload(client, c, file, 201 * 1024**2)
        assert calls == ["GET", "POST", "GET"]
    asyncio.run(run())


def test_edit_task_end_to_end(real_mongo_db, monkeypatch):
    db = real_mongo_db.db
    c = model()
    app = FastAPI()
    app.include_router(videos.router)
    principal = ApiPrincipal("end_user", "tenant", "user")
    app.dependency_overrides[require_api_principal] = lambda: principal
    for module in (videos, jobs):
        monkeypatch.setattr(module, "get_db", lambda: db)
    for module in (jobs, worker):
        monkeypatch.setattr(module, "allowed", AsyncMock(return_value=True))
        monkeypatch.setattr(module, "resolve", AsyncMock(return_value=c))
    storage = SimpleNamespace(storage_backend="oss", bucket=SimpleNamespace(
        head_object=lambda path: SimpleNamespace(content_length=123)),
        sign_url=lambda path, expires: "https://storage.test/" + path)
    for module in (videos, inputs):
        monkeypatch.setattr(module, "AliyunOSSUploader", lambda: storage)
    calls = []

    def upstream(req):
        calls.append(req.method)
        if req.method == "POST":
            assert json.loads(req.content)["input"]["media"][0]["url"] == "https://storage.test/old.mp4"
            return httpx.Response(200, json={"output": {"task_id": "existing", "task_status": "PENDING"}})
        return httpx.Response(200, json={"output": {"task_status": "SUCCEEDED", "video_url": "https://cdn.test/result"},
                                         "usage": {"input_video_duration": 3, "output_video_duration": 4}})
    original = httpx.AsyncClient
    monkeypatch.setattr(worker, "httpx", SimpleNamespace(AsyncClient=lambda **kw: original(
        transport=httpx.MockTransport(upstream), **kw)))
    monkeypatch.setattr(worker, "download", AsyncMock(return_value="new.mp4"))

    async def run():
        nonlocal principal
        owner = principal
        await db.video_tasks.insert_one(dict(_id="old", status="completed", main_id="tenant", user_id="user",
                                             seconds=3, created_at=worker.now(), session="chat", message="msg",
                                             object_path="old.mp4"))
        body = dict(model_id=c["id"], prompt="blue", operation="edit", request_id="request-1")
        async with original(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            for org, user in [("other", "user"), ("tenant", "other")]:
                principal = ApiPrincipal("end_user", org, user)
                assert (await http.post("/videos/old/edit", json=body)).status_code == 403
                assert (await http.get("/videos/old")).status_code == 404
            principal = owner
            assert (await http.post("/videos/old/edit", json=dict(body, operation="unknown"))).status_code == 422
            c["media"]["video"]["operations"] = []
            assert (await http.post("/videos/old/edit", json=body)).status_code == 400
            c["media"]["video"]["operations"] = ["edit"]
            ids = [(await http.post("/videos/old/edit", json=body)).json()["id"] for _ in range(2)]
            assert ids[0] == ids[1]
            await worker.step(db)
            await db.video_tasks.update_one({"_id": ids[0]}, {"$set": {"due": worker.now()}})
            await worker.step(db)
            await worker.step(db)
            assert calls == ["POST", "GET"]
            result = (await http.get("/videos/" + ids[0])).json()
            assert result["status"] == "completed" and result["object_path"] == "new.mp4"
            assert result["source_id"] == "old" and result["session"] == "chat" and result["message"] == "msg"
            assert (await http.get("/videos/old")).json()["object_path"] == "old.mp4"
            assert await db.video_tasks.count_documents({}) == 2
            assert (await db.media_usage.find_one({}))["cost"] == 11
    real_mongo_db.run(run())


def test_local_source_requires_explicit_upload_or_reachable_url(monkeypatch, tmp_path):
    c = model()
    task = dict(source_id="original", main_id="tenant", user_id="user", operation="edit")
    path = tmp_path / "video.mp4"
    path.write_bytes(b"mock")
    storage = SimpleNamespace(storage_backend="local", local_file_path=lambda key: path,
                              sign_url=lambda key, expires: "/local/file")
    monkeypatch.setattr(inputs, "AliyunOSSUploader", lambda: storage)
    monkeypatch.setattr(inputs, "original", AsyncMock(return_value={"object_path": "video.mp4", "seconds": 3}))
    upload = AsyncMock(return_value="oss://private/clip")
    monkeypatch.setattr(inputs, "upload", upload)

    async def run():
        with pytest.raises(ValueError, match="source_unreachable"):
            await inputs.source_url(None, None, c, task)
        storage.sign_url = lambda key, expires: "https://storage.test/signed"
        assert await inputs.source_url(None, None, c, task) == "https://storage.test/signed"
        upload.assert_not_called()
        c["media"]["video"]["temporaryUpload"] = True
        assert await inputs.source_url(None, None, c, task) == "oss://private/clip"
        upload.assert_awaited_once()
        for seconds in (1, 46):
            with pytest.raises(ValueError, match="input_duration"):
                inputs.validate_source(c["media"]["video"], "edit", dict(seconds=seconds))
    asyncio.run(run())
