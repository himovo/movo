import asyncio
import json
import logging
from types import SimpleNamespace

from app.llm.providers.default_openai import DefaultOpenAIClient
from app.llm.stream_metrics import StreamMetrics, current_metrics
from app.llm.types import Message, Role


def test_stream_timing_accounts_for_tool_buffering_and_usage(monkeypatch, caplog):
    caplog.set_level(logging.INFO, logger="app.llm.stream_metrics")
    clock = [0]
    monkeypatch.setattr("app.llm.stream_metrics.perf_counter", lambda: clock[0])

    async def upstream():
        for raw in [
            {"choices": [{"delta": {"reasoning_content": "private reasoning"}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "x", "type": "function",
                "function": {"name": "lookup", "arguments": "private argument"}}]}}]},
            {"choices": [], "usage": {"prompt_tokens": 200, "completion_tokens": 50,
                "completion_tokens_details": {"reasoning_tokens": 30}, "prompt_cache_hit_tokens": 70}},
        ]:
            clock[0] += 1
            delta = SimpleNamespace(role=None, content=None, tool_calls=None)
            if raw["choices"] and "tool_calls" in raw["choices"][0]["delta"]:
                delta.tool_calls = [SimpleNamespace(index=0, id="x", function=SimpleNamespace(name="lookup", arguments="private argument"))]
            yield SimpleNamespace(model_dump=lambda: raw, usage=None, choices=[
                SimpleNamespace(delta=delta, finish_reason=None)] if raw["choices"] else [])

    async def create(**kwargs):
        assert kwargs["extra_body"]["reasoning_effort"] == "high"
        clock[0] += 1
        return upstream()

    client = object.__new__(DefaultOpenAIClient)
    client.model = "test"
    client.reasoning_body = {"reasoning_effort": "high", "key": "private key"}
    client.client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))

    async def buffered():
        async for chunk in client.astream([Message(role=Role.USER, content="private prompt")]):
            assert chunk.tool_calls
            clock[0] += 2
        yield {"type": "tool-call"}
        yield {"type": "finish"}

    async def consume():
        metrics = StreamMetrics("session", "model")
        async for _ in metrics.observe(buffered()):
            assert current_metrics.get() is None
            clock[0] += 1

    asyncio.run(consume())
    record, = [r for r in caplog.messages if r.startswith("model_gateway_perf ")]
    assert "private" not in record
    data = json.loads(record.split(" ", 1)[1])
    assert data["first_reasoning_ms"] == data["first_chunk_ms"] == 2000
    assert data["first_output_ms"] == 3000
    assert data["upstream_wait_ms"] == 4000
    assert data["first_emit_ms"] == data["provider_stream_ms"] == 6000
    assert data["downstream_wait_ms"] == 2000
    assert data["total_ms"] == 8000
    assert data["reasoning_effort"] == "high"
    assert data["reasoning_tokens"] == 30
    assert data["cached_tokens"] == 70
    assert data["input_tokens"] == 200 and data["output_tokens"] == 50
    assert data["status"] == "ok"
