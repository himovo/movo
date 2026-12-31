import asyncio
import json

import httpx
import pytest

from app.llm.configured_models import build_llm_client_from_config
from app.llm.types import Message, Role


@pytest.mark.parametrize("body", [None, {"reasoning_effort": "low"}, {"enable_thinking": False},
                                  {"thinking": {"type": "disabled"}}, {"custom": {"budget": 512}}])
def test_chat_wire_options(body):
    requests = []

    def send(request):
        data = json.loads(request.content)
        requests.append(data)
        message = {"role": "assistant", "content": "done"}
        choice = {"index": 0, "finish_reason": "stop", "delta" if data["stream"] else "message": message}
        result = {"id": "test", "created": 1, "model": "test", "choices": [choice], "object": "chat.completion"}
        if data["stream"]:
            return httpx.Response(200, headers={"content-type": "text/event-stream"},
                                  text=f"data: {json.dumps(result)}\n\ndata: [DONE]\n\n")
        return httpx.Response(200, json=result)

    async def run():
        config = {"model_name": "test", "api_key": "test", "base_url": "https://test.invalid/v1",
                  "reasoning": {"body": body} if body else None}
        for stage in ("dsh_agent_turn", "model_connectivity_test", "vision"):
            client = build_llm_client_from_config(config, stage=stage)._inner
            async with httpx.AsyncClient(transport=httpx.MockTransport(send)) as http:
                client.client = client.client.with_options(http_client=http)
                messages = [Message(role=Role.USER, content="test")]
                await client.ainvoke(messages, extra_body={"metadata": {"id": "test"}})
                assert [r.message.content async for r in client.astream(messages)] == ["done"]
                await client.ainvoke(messages, extra_body={"thinking_budget": 100})
                for data in requests[-3:-1]:
                    fields = {k: data[k] for k in ("thinking", "enable_thinking", "reasoning_effort", "custom") if k in data}
                    assert fields == ({} if stage == "vision" else body or {})
                assert requests[-3]["metadata"] == {"id": "test"}
                assert requests[-1]["thinking_budget"] == 100
                assert not {"thinking", "enable_thinking", "reasoning_effort"}.intersection(requests[-1])

    asyncio.run(run())


def test_scoped_turn_selection_and_catalog(monkeypatch):
    from unittest.mock import AsyncMock
    from app.dsh_runtime.model_gateway import reasoning
    from app.llm.configured_models import _to_public_option

    policy = {"level": "high", "body": {"reasoning_effort": "high"},
              "choices": {"off": {"enable_thinking": False}, "high": {"reasoning_effort": "high"}}}
    config = {"reasoning": policy}
    assert _to_public_option(config, {})["reasoning"] == {"levels": ["off", "high"], "defaultLevel": "high"}
    assert "reasoning" not in _to_public_option({"reasoning": {"level": "high"}}, {})
    collection = AsyncMock()
    monkeypatch.setattr(reasoning, "get_db", lambda: {"agent_kernel_bindings": collection})

    async def run():
        args = ("tenant", "user", "kernel", "model")
        locked = {"reasoning": {"body": policy["body"]}}
        collection.find_one.return_value = {"active_turn": {"message_id": "reply-2"}}
        assert await reasoning.resolve_turn_config(locked, *args) == (locked, "reply-2")
        collection.find_one.return_value = None
        assert await reasoning.resolve_turn_config(config, *args) == (config, "")
        for source in ("desktop_dsh_native", "desktop_dsh_code", "web"):
            scope = {}
            collection.find_one.return_value = {"active_turn": {"turn_metadata": {
                "source": source, "local_attachments": True,
            }}}
            await reasoning.resolve_turn_config(config, *args, metadata=scope)
            expected = {"desktop_code": True, "local_attachments": True} if source == "desktop_dsh_code" else {}
            assert scope == expected
        for level in ("off", "forged", None):
            collection.find_one.return_value = {"active_turn": {"turn_metadata": {"reasoning_level": level}}}
            result, _ = await reasoning.resolve_turn_config(config, *args)
            assert result["reasoning"]["body"] == ({"enable_thinking": False} if level == "off" else policy["body"])
        assert collection.find_one.call_args.args[0] == {
            "tenant_id": "tenant", "current": True, "model_instance_id": "model", "kernel_session_id": "kernel",
            "active_turn.status": "running", "active_turn.turn_metadata.initiator_user_id": "user",
        }
        assert config["reasoning"]["level"] == "high"
    asyncio.run(run())


def test_preference_isolation_and_draft_initialization(monkeypatch):
    from unittest.mock import AsyncMock
    from app.api.endpoints import reasoning_preferences as prefs
    from app.api.principal import ApiPrincipal

    collection = AsyncMock()
    monkeypatch.setattr(prefs, "get_db", lambda: {"reasoning_preferences": collection})
    user = ApiPrincipal("end_user", "tenant", "alice")

    async def run():
        ids = set()
        for principal, model, session in [
            (user, "a", ""), (user, "a", "A"), (user, "a", "B"), (user, "b", "A"),
            (ApiPrincipal("end_user", "tenant", "bob"), "a", "A"),
            (ApiPrincipal("end_user", "other", "alice"), "a", "A"),
        ]:
            payload = prefs.Selection(model=model, session=session, level="low", initialize=True)
            await prefs.save_selection(payload, principal)
            scope, update = collection.update_one.call_args.args
            ids.add(scope["_id"])
            assert update == {"$setOnInsert": {"level": "low"}}
            collection.find_one.return_value = {"level": "low"}
            assert await prefs.read_selection(model, session, principal) == {"level": "low"}
            assert collection.find_one.call_args.args[0] == scope
        assert len(ids) == 6
        await prefs.save_selection(prefs.Selection(model="a", session="A", level=""), user)
        assert collection.update_one.call_args.args[1] == {"$set": {"level": ""}}

    asyncio.run(run())


def test_preview_requires_service_identity():
    from app.api.endpoints.models import ModelTestPayload, stream_model_test
    from app.api.principal import ApiPrincipal
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as caught:
        asyncio.run(stream_model_test("model", ModelTestPayload(preview={"body": {"test": 1}}),
                                      principal=ApiPrincipal("end_user", "tenant", "user")))
    assert caught.value.status_code == 403


def test_gateway_propagates_active_reply_to_usage_without_reasoning_options(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from app.dsh_runtime.model_gateway import reasoning, service

    collection = AsyncMock()
    collection.find_one.side_effect = [
        {"active_turn": {"message_id": value}} for value in ("reply-a", "reply-a", "reply-b")
    ]
    monkeypatch.setattr(reasoning, "get_db", lambda: {"agent_kernel_bindings": collection})
    monkeypatch.setattr(service, "get_model_config", AsyncMock(return_value={"id": "model"}))
    monkeypatch.setattr(service, "build_llm_client_from_config", lambda config, **kw: kw["output_spec"])
    request = SimpleNamespace(sessionId="opaque-session", profileVersion="profile")

    async def run():
        specs = [
            await service.ModelGatewayService._configured_client("model", "tenant", request, "user")
            for _ in range(3)
        ]
        assert [spec["message_id"] for spec in specs] == ["reply-a", "reply-a", "reply-b"]
        assert all(spec["session_id"] == request.sessionId for spec in specs)

    asyncio.run(run())
