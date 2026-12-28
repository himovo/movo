import asyncio
import ssl
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import HTTPException

from app.api.endpoints import videos
from app.api.principal import ApiPrincipal
from app.services.videos import recovery, result_transport, worker


@pytest.mark.parametrize("address", ["8.8.8.8", b"8.8.8.8"])
def test_pinned_proxy_and_direct_tls_verify_origin(address):
    context = result_transport.result_context("8.8.8.8", "assets.example.org")
    assert context.check_hostname and context.verify_mode == ssl.CERT_REQUIRED
    stream = context.wrap_bio(ssl.MemoryBIO(), ssl.MemoryBIO(), False, address, None)
    assert stream.server_hostname == "assets.example.org"
    proxy = context.wrap_bio(ssl.MemoryBIO(), ssl.MemoryBIO(), server_hostname="proxy.example.org")
    assert proxy.server_hostname == "proxy.example.org"


def test_result_isolation(monkeypatch, caplog):
    seen = []
    client = httpx.AsyncClient

    def upstream(request):
        seen.append(request)
        return httpx.Response(302, headers={"location": "https://other.example.org/"})

    def external(**kw):
        return client(transport=httpx.MockTransport(upstream), **kw)

    monkeypatch.setattr(result_transport.httpx, "AsyncClient", external)
    config = {"base_url": "https://provider.example.org", "api_key": "secret",
              "media": {"video": {"protocol": "openai"}}}

    async def run():
        loop = asyncio.get_running_loop()
        records = [(None, None, None, None, ("8.8.8.8", 443))]
        monkeypatch.setattr(loop, "getaddrinfo", AsyncMock(return_value=records))
        source = "https://cdn.example.org:8443/out.mp4?access=private"
        async with result_transport.result_stream(None, config, source) as response:
            assert response.status_code == 302
        assert len(seen) == 1
        assert seen[0].url.host == "8.8.8.8"
        assert seen[0].headers["host"] == "cdn.example.org:8443"
        assert "authorization" not in seen[0].headers
        records.append((None, None, None, None, ("127.0.0.1", 443)))
        for invalid in [source, "http://cdn.example.org/a", "https://user@cdn.example.org/a"]:
            with pytest.raises(ValueError):
                async with result_transport.result_stream(None, config, invalid):
                    pytest.fail("unsafe result requested")
        assert len(seen) == 1

    caplog.set_level("INFO", logger="httpx")
    asyncio.run(run())
    assert "access=private" not in caplog.text


def test_retry_only_recovers_existing_job(real_mongo_db, monkeypatch):
    db = real_mongo_db.db
    monkeypatch.setattr(videos, "get_db", lambda: db)
    config = dict(base_url="https://provider.example.org", api_key="test",
                  media={"video": {"protocol": "dashscope"}})
    monkeypatch.setattr(worker, "resolve", AsyncMock(return_value=config))
    calls = []

    def query(req):
        calls.append(req.method)
        assert req.url.path.endswith("/tasks/original")
        return httpx.Response(200, json={"output": {"task_status": "SUCCEEDED",
                                                    "video_url": "https://cdn.example.org/new"}})

    original = httpx.AsyncClient
    monkeypatch.setattr(worker, "httpx", SimpleNamespace(
        AsyncClient=lambda **kw: original(transport=httpx.MockTransport(query), **kw)))
    save = AsyncMock(side_effect=[httpx.ConnectError("private details"), "final.mp4"])
    monkeypatch.setattr(worker, "download", save)

    async def run():
        owner = ApiPrincipal("end_user", "tenant", "user")
        await db.video_tasks.insert_one(dict(
            _id="video", status="saving", main_id="tenant", user_id="user", errors=5,
            created_at=worker.now() - timedelta(hours=1), model_id="model", provider_id="original",
            source="https://cdn.example.org/old", due=worker.now()))
        await db.media_usage.insert_one({"_id": "video:video", "cost": 2.7})
        await worker.step(db)
        job = await db.video_tasks.find_one({})
        assert job["status"] == "save_failed" and "source" not in job
        assert job["last_error"] == "ConnectError"
        assert videos.present(job)["can_retry_save"]
        for tenant, user in [("tenant", "other"), ("other", "user")]:
            with pytest.raises(HTTPException) as denied:
                await videos.retry_video_save("video", ApiPrincipal("end_user", tenant, user))
            assert denied.value.status_code == 409
        results = await asyncio.gather(*(videos.retry_video_save("video", owner) for _ in range(2)),
                                       return_exceptions=True)
        assert results.count({"status": "saving"}) == 1
        assert sum(isinstance(r, HTTPException) and r.status_code == 409 for r in results) == 1
        await asyncio.gather(worker.step(db), worker.step(db))
        saved = await db.video_tasks.find_one({})
        assert saved["status"] == "completed" and "last_error" not in saved
        assert save.await_args.args[2]["source"].endswith("/new")
        assert calls == ["GET"]
        assert await db.media_usage.count_documents({}) == 1
        assert (await db.media_usage.find_one({}))["cost"] == 2.7
        assert not await recovery.retry_save(db, {"_id": "video"})
        for hours in (1, -1):
            await db.video_tasks.insert_one(dict(_id=str(hours), status="save_failed", source="https://cdn/a",
                                                 source_expires=worker.now() + timedelta(hours=hours)))
            assert await recovery.retry_save(db, {"_id": str(hours)}) == (hours > 0)
    real_mongo_db.run(run())
