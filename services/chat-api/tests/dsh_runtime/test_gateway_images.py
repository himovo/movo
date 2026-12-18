import asyncio
import hashlib

import httpx
from fastapi import FastAPI

from app.api.endpoints import dsh_model_gateway as gateway
from app.dsh_runtime.model_gateway.image_cache import ImageCache


def test_image_exchange_before_model_dispatch(monkeypatch):
    app = FastAPI()
    app.include_router(gateway.router)
    tokens = gateway.ModelGatewayTokenService("test" * 10)
    cache = ImageCache()
    monkeypatch.setattr(gateway, "_token_service", lambda: tokens)
    monkeypatch.setattr(gateway, "image_cache", cache)
    received = []

    async def stream(self, request, claims):
        received.append(request.messages[0]["content"][0]["content"][0]["image_url"]["url"])

        async def events():
            yield {"type": "finish"}
        return events()

    monkeypatch.setattr(gateway.ModelGatewayService, "stream", stream)
    url = "data:image/png;base64,AQID"
    ref = "movo-image:" + hashlib.sha256(url.encode()).hexdigest()

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://local") as client:
            async def post(value, user="a", tenant="t", session="s"):
                token = tokens.issue(tenant_id=tenant, user_id=user, profile_version="p", model_instance_id="m")
                block = {"type": "image_url", "image_url": {"url": value}}
                wrapper = {"type": "tool-result", "content": [block]}
                return await client.post("/internal/dsh/model/generate", headers={
                    "authorization": "Bearer " + token, "x-movo-images": "v1",
                }, json=dict(profileVersion="p", modelInstanceId="m", provider="askai-model-gateway",
                             model="model", sessionId=session, imageRefs=value == ref,
                             messages=[{"role": "user", "content": [wrapper]}]))

            assert (await post(url)).headers["x-movo-images"] == "v1"
            assert (await post(ref)).status_code == 200
            for other in (dict(user="b"), dict(tenant="other"), dict(session="another")):
                assert (await post(ref, **other)).status_code == 409
            assert received == [url, url]
            cache.ttl = 0
            await post(url)
            assert (await post(ref)).json()["error"]["code"] == "image_cache_miss"
            assert cache.size == 0
            cache.limit = 1
            assert "x-movo-images" not in (await post(url)).headers
            assert cache.size == 0

    asyncio.run(run())
