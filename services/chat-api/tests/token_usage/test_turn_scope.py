import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from app.enterprise_capabilities.runtime.contracts import CapabilityExecutionContext
from app.enterprise_capabilities.runtime.service import InternalCapabilityService
from app.infrastructure import runtime_services
from app.llm.instrumented_client import InstrumentedLLMClient
from app.token_usage.turn_scope import current_turn


def test_concurrent_capabilities_keep_vision_and_text_in_their_turn(monkeypatch):
    submit = AsyncMock(return_value=True)
    monkeypatch.setattr(runtime_services, "token_usage_dispatcher", SimpleNamespace(submit=submit))

    async def handler(args, context):
        for stage in ["vision", "planning", "compose", "memory"]:
            await asyncio.sleep(0)
            model = Mock()
            model.ainvoke = AsyncMock(return_value=SimpleNamespace(usage={"total_tokens": 7}, raw_response={}))
            model.consume_invocation_record.return_value = {}
            client = InstrumentedLLMClient(model, model_name=stage, model_id=stage, stage=stage)
            await client.ainvoke([])
        return {}

    async def invoke(key):
        ctx = CapabilityExecutionContext(
            tenant_id="tenant", user_id=key, conversation_id="conversation-" + key, kernel_session_id="kernel-" + key,
            profile_version="v", message_id="reply-" + key, action_id="action",
        )
        await InternalCapabilityService(Mock(require=Mock(return_value=handler))).execute("tool", {}, ctx)
        assert current_turn.get() is None

    async def run():
        await asyncio.gather(invoke("a"), invoke("b"))

    asyncio.run(run())
    records = [call.args[0] for call in submit.await_args_list]
    assert len(records) == 8
    for key in ("a", "b"):
        linked = [row for row in records if row.user_request_id == "reply-" + key]
        assert [row.stage for row in linked] == ["vision", "planning", "compose"]
        assert all(row.session_id == "kernel-" + key for row in linked)
        assert sum(row.total_tokens for row in linked) == 21
    assert all(not row.user_request_id for row in records if row.stage == "memory")


def test_stream_captures_purpose_without_arguments(monkeypatch):
    submit = AsyncMock(return_value=True)
    monkeypatch.setattr(runtime_services, "token_usage_dispatcher", SimpleNamespace(submit=submit))

    async def stream(messages):
        for key in ("a", "a", "b"):
            yield SimpleNamespace(tool_calls=[{"id": key, "name": "knowledge_search", "arguments": "secret"}],
                                  usage={"total_tokens": 9}, raw_response={})

    async def run():
        model = Mock()
        model.astream = stream
        model.consume_invocation_record.return_value = {}
        client = InstrumentedLLMClient(model, model_name="model", model_id="id", stage="dsh_agent_turn")
        assert len([chunk async for chunk in client.astream([])]) == 3

    asyncio.run(run())
    record = submit.await_args.args[0]
    assert record.call_tools == ["knowledge_search"] and "secret" not in str(record)
    assert record.total_tokens == 9


def test_purpose_never_exposes_private_text_or_tool_arguments():
    from app.token_usage.call_purpose import CallPurpose
    purpose = CallPurpose()
    purpose.observe(SimpleNamespace(content="Check the layout", reasoning_content="private"))
    purpose.observe(SimpleNamespace(tool_calls=[{"function": {"name": "run_script", "arguments": "private"}}]))
    assert purpose.fields(True, "completed") == {"call_kind": "tools", "call_tools": ["run_script"]}
    assert purpose.fields(False, "completed")["call_caption"] == "Check the layout"
    assert purpose.fields(False, "failed") == {}
