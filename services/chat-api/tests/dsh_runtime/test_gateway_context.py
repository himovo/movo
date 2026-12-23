import asyncio
from unittest.mock import AsyncMock

import pytest
from openai.types.chat import ChatCompletionChunk

from app.dsh_runtime.model_gateway import service
from app.dsh_runtime.model_gateway.context_guard import ContextOverflow, check_tool_budget, input_budget
from app.dsh_runtime.model_gateway.token import ModelGatewayClaims
from app.infrastructure.runtime_services import token_usage_dispatcher
from app.llm.types import Message, Role


def test_context_error_variants():
    classify = service.ModelGatewayService._classify_provider_failure
    expected = ("context_window_exceeded", False)
    assert classify(RuntimeError("request (273384 tokens) exceeds the available context size (262144 tokens)")) == expected
    error = RuntimeError("Bad Request")
    error.body = {"error": {"type": "exceed_context_size_error"}}
    assert classify(error) == expected
    assert classify(RuntimeError("400 invalid argument")) != expected


def test_tool_budget_preserves_history_and_reserves_output():
    budget = input_budget({"model_name": "test", "max_context_tokens": 8192}, 2048)
    assert budget == 6144
    history = [Message(role=Role.USER, content="x" * 14000)]
    result = Message(role=Role.TOOL, tool_call_id="a", content="\u62a5\u8868" * 1200)
    check_tool_budget([result], [], budget)
    with pytest.raises(ContextOverflow):
        check_tool_budget([*history, result], [], budget)
    assert len(result.content) == 2400
    check_tool_budget([result, Message(role=Role.USER, content="summarize")], [], 100)


@pytest.mark.parametrize("mode", ["text", "tool", "missing", "write_error", "empty_retry", "overflow"])
def test_provider_stream_through_gateway(monkeypatch, mode):
    config = dict(api_key="offline", base_url="http://127.0.0.1:1", model_name="test")
    monkeypatch.setattr(service, "get_model_config", AsyncMock(return_value=config))
    submit = AsyncMock(return_value=True)
    if mode == "write_error":
        submit.side_effect = RuntimeError("queue unavailable")
    monkeypatch.setattr(token_usage_dispatcher, "submit", submit)
    calls = []

    async def provider(**kwargs):
        assert kwargs["stream_options"]["include_usage"]
        calls.append(1)
        if mode == "overflow":
            raise RuntimeError("400 exceed_context_size_error")
        return frames()

    async def frames():
        empty = mode == "empty_retry" and len(calls) == 1
        if not empty:
            delta = {"content": "ok"}
            if mode == "tool":
                delta = {"tool_calls": [{"index": 0, "id": "a", "type": "function",
                                         "function": {"name": "lookup", "arguments": "{}"}}]}
            yield ChatCompletionChunk(id="a", created=0, model="test", object="chat.completion.chunk",
                                      choices=[dict(index=0, delta=delta, finish_reason="stop")])
        if mode != "missing" and (mode != "empty_retry" or empty):
            yield ChatCompletionChunk(id="b", created=0, model="test", object="chat.completion.chunk",
                                      choices=[], usage=dict(prompt_tokens=240000, completion_tokens=9,
                                                             total_tokens=240009))

    build = service.build_llm_client_from_config

    def factory(*args, **kwargs):
        client = build(*args, **kwargs)
        client._inner.client.chat.completions.create = provider
        return client

    monkeypatch.setattr(service, "build_llm_client_from_config", factory)

    async def run():
        req = service.ModelGatewayRequest(profileVersion="v", modelInstanceId="m", model="test",
                                          provider="askai-model-gateway", messages=[dict(role="user", content="test")])
        claims = ModelGatewayClaims("t", "v", "m", 0, 1, "u")
        return [event async for event in await service.ModelGatewayService().stream(req, claims)]

    events = asyncio.run(run())
    assert submit.await_count == len(calls) == (2 if mode == "empty_retry" else 1)
    if mode == "overflow":
        assert events[0]["error"]["code"] == "context_window_exceeded"
        assert not events[0]["error"]["retryable"]
    elif mode in ("missing", "empty_retry"):
        assert [e["type"] for e in events] == ["text-delta", "finish"]
    else:
        assert [e["type"] for e in events] == ["tool-call" if mode == "tool" else "text-delta", "usage", "finish"]
        assert events[1]["usage"] == {"inputTokens": 240000, "outputTokens": 9}
        assert submit.call_args.args[0].prompt_tokens == 240000
