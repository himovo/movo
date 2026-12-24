from __future__ import annotations

import asyncio
import json
from copy import deepcopy
from typing import Any
from unittest.mock import AsyncMock

import pytest

from app.dsh_runtime.model_gateway.service import (
    ModelGatewayFailure,
    ModelGatewayRequest,
    ModelGatewayService,
)
from app.dsh_runtime.model_gateway import reasoning, service as model_gateway_service
from app.dsh_runtime.model_gateway.token import ModelGatewayTokenService
from app.dsh_runtime.profile import (
    InMemoryRuntimeProfileStore,
    ModelProfileCompiler,
    RuntimeProfileResolver,
    RuntimeProfileBundle,
    RuntimeProfilePublisher,
    RuntimeProfileSnapshot,
)
from app.llm.base import BaseLLMClient
from app.dsh_runtime.profile.skills.models import DshSkillDefinition, WritingStyleDefinition
from app.llm.types import LLMResponse, Message, Role


class FakeCatalog:
    def __init__(self) -> None:
        self.instances = {
            "model-a": {
                "_id": "model-a",
                "main_id": "tenant-a",
                "provider_id": "provider-a",
                "model_name": "deepseek-chat",
                "display_name": "Default A",
                "status": "active",
                "capabilities": ["chat", "tools"],
                "max_context_tokens": 64_000,
                "settings": {"max_output_tokens": 4096},
            },
            "model-b": {
                "_id": "model-b",
                "main_id": "tenant-a",
                "provider_id": "provider-a",
                "model_name": "deepseek-reasoner",
                "display_name": "Explicit B",
                "status": "active",
                "capabilities": ["chat", "reasoning"],
                "settings": {"max_output_tokens": 8192},
            },
            "model-foreign": {
                "_id": "model-foreign",
                "main_id": "tenant-b",
                "provider_id": "provider-a",
                "model_name": "forbidden",
                "status": "active",
                "capabilities": ["chat"],
            },
        }
        self.provider = {
            "_id": "provider-a",
            "name": "ASKAI managed provider",
            "provider_type": "openai_compatible",
            "status": "active",
            "api_key": "LONG-LIVED-SECRET-MUST-NOT-LEAK",
        }

    async def resolve(self, tenant_id: str, model_instance_id: str | None):
        selected = model_instance_id or "model-a"
        return deepcopy(self.instances[selected]), deepcopy(self.provider)


class FakeClient(BaseLLMClient):
    def __init__(self, *, failure: Exception | None = None) -> None:
        self.failure = failure
        self.calls: list[tuple[list[Message], dict[str, Any]]] = []

    async def ainvoke(self, messages: list[Message], **kwargs: Any) -> LLMResponse:
        if self.failure is not None:
            raise self.failure
        self.calls.append((messages, kwargs))
        return LLMResponse(
            message=Message(role=Role.ASSISTANT, content="configured model answer"),
            usage={"prompt_tokens": 11, "completion_tokens": 7},
        )

    async def astream(self, messages: list[Message], **kwargs: Any):
        self.calls.append((messages, kwargs))
        yield LLMResponse(message=Message(role=Role.ASSISTANT, content="configured "))
        yield LLMResponse(
            message=Message(role=Role.ASSISTANT, content="model answer"),
            usage={"prompt_tokens": 11, "completion_tokens": 7},
        )

    async def ainvoke_structured(self, messages: list[Message], schema: Any, **kwargs: Any):
        raise NotImplementedError


def test_agent_name_changes_runtime_profile_and_host_identity() -> None:
    async def run() -> None:
        identity = {"name": "Atlas"}

        async def resolve(_tenant_id: str) -> dict[str, str]:
            return dict(identity)

        compiler = ModelProfileCompiler(FakeCatalog(), agent_presentation_resolver=resolve)
        first = await compiler.compile(tenant_id="tenant-a")
        assert first.agent_name == "Atlas"
        assert first.host_payload(gateway_url="http://gateway", access_token="token")["agentName"] == "Atlas"
        identity["name"] = "Nova"
        second = await compiler.compile(tenant_id="tenant-a")
        assert second.agent_name == "Nova"
        assert second.profile_version != first.profile_version

    asyncio.run(run())


def test_legacy_profile_export_keeps_original_wire_shape() -> None:
    async def run() -> None:
        compiler = ModelProfileCompiler(FakeCatalog())
        current = await compiler.compile(tenant_id="tenant-a")
        document = current.model_dump(mode="json", exclude={
            "agent_name", "content_hash", "profile_version", "plugins", "plugin_versions", "runtime_placement",
            "deferred_plugins",
        })
        old_hash = compiler.content_hash(document)
        legacy = current.model_copy(update={"content_hash": old_hash, "profile_version": f"rp-{old_hash[:24]}"})
        exported = RuntimeProfileBundle.export(legacy)
        assert "agent_name" not in json.loads(exported)
        assert RuntimeProfileBundle.load(exported) == legacy

    asyncio.run(run())


def test_profile_compile_publish_rollback_disable_and_secret_exclusion() -> None:
    asyncio.run(_test_profile_compile_publish_rollback_disable_and_secret_exclusion())


def test_previous_runtime_bundle_with_inline_skill_still_loads() -> None:
    current = asyncio.run(ModelProfileCompiler(FakeCatalog()).compile(tenant_id="tenant-a"))
    document = current.model_dump(mode="json")
    document["skills"] = [{
        "name": "legacy-skill", "display_name": "Legacy Skill", "version": "skill-v1",
        "source_id": "old-1", "source_scope": "personal", "kind": "ordinary",
        "description": "Existing ZIP Skill", "content": "Follow these instructions.",
        "bundle_digest": "a" * 64, "bundle_archive_base64": "YWJj",
    }]
    document["skill_versions"] = ["skill-v1"]
    payload = {key: value for key, value in document.items() if key not in {"content_hash", "profile_version"}}
    document["content_hash"] = ModelProfileCompiler.content_hash(payload)
    document["profile_version"] = f"rp-{document['content_hash'][:24]}"
    loaded = RuntimeProfileBundle.load(json.dumps(document))
    assert loaded.skills[0].bundle_archive_base64 == "YWJj"
    assert loaded.skills[0].bundle_archive_id == ""


def test_historical_desktop_profile_survives_additive_plugin_install_only() -> None:
    base = asyncio.run(ModelProfileCompiler(FakeCatalog()).compile(tenant_id="tenant-a"))
    greet = {"name": "dsh-plugin-greet", "version": "0.3.2", "tool_names": ["greet"]}
    old = base.model_copy(update={
        "plugins": ({"name": "existing", "version": "1.0.0"},),
        "plugin_versions": ("existing@1.0.0",),
    })
    added = old.model_copy(update={
        "plugins": (*old.plugins, greet),
        "plugin_versions": (*old.plugin_versions, "dsh-plugin-greet@0.3.2"),
    })
    assert old.is_execution_compatible_with(added)
    assert not added.is_execution_compatible_with(old)
    changed = added.model_copy(update={
        "plugins": ({"name": "existing", "version": "2.0.0"}, greet),
    })
    assert not old.is_execution_compatible_with(changed)
    assert not old.is_execution_compatible_with(added.model_copy(update={"model_name": "another-model"}))


def test_historical_desktop_profile_survives_additive_skill_install_only() -> None:
    base = asyncio.run(ModelProfileCompiler(FakeCatalog()).compile(tenant_id="tenant-a"))
    skill = DshSkillDefinition(
        name="new-skill", version="skill-v2", source_id="new-1",
        source_scope="personal", kind="ordinary", description="New skill",
        content="Use this skill when requested.",
    )
    added = base.model_copy(update={
        "skills": (*base.skills, skill),
        "skill_versions": (*base.skill_versions, skill.version),
    })
    assert base.is_execution_compatible_with(added)
    assert not added.is_execution_compatible_with(base)
    changed = added.model_copy(update={"skills": (*base.skills, skill.model_copy(update={"content": "Changed"}))})
    assert not added.is_execution_compatible_with(changed)


def test_historical_desktop_profile_survives_other_additive_capabilities() -> None:
    base = asyncio.run(ModelProfileCompiler(FakeCatalog()).compile(tenant_id="tenant-a"))
    style = WritingStyleDefinition(
        ref="style-" + "a" * 24, version="style-v1", source_id="style-1",
        source_scope="personal", name="New style", instructions="Write clearly.",
    )
    additions = {
        "tool_versions": (*base.tool_versions, "new-tool-v1"),
        "workflow_versions": (*base.workflow_versions, "new-workflow-v1"),
        "writing_styles": (*base.writing_styles, style),
    }
    expanded = base.model_copy(update=additions)
    assert base.is_execution_compatible_with(expanded)
    assert not expanded.is_execution_compatible_with(base)
    assert not base.is_execution_compatible_with(expanded.model_copy(update={"model_name": "different"}))


async def _test_profile_compile_publish_rollback_disable_and_secret_exclusion() -> None:
    catalog = FakeCatalog()
    compiler = ModelProfileCompiler(catalog)
    first = await compiler.compile(tenant_id="tenant-a")
    repeated = await compiler.compile(tenant_id="tenant-a")
    assert repeated == first
    assert first.tool_versions == first.skill_versions == first.workflow_versions == first.plugin_versions == ()
    equivalent_version = first.model_copy(update={
        "profile_version": "rp-" + "b" * 24,
        "content_hash": "b" * 64,
    })
    assert first.is_execution_compatible_with(equivalent_version)
    legacy_wire = first.model_dump(mode="json", exclude={"plugins", "plugin_versions"})
    legacy_wire.update({"profile_version": "rp-" + "c" * 24, "content_hash": "c" * 64})
    legacy_shape = RuntimeProfileSnapshot.model_validate(legacy_wire)
    assert first.is_execution_compatible_with(legacy_shape)
    changed_contract = first.model_copy(update={"display_name": "different execution contract"})
    assert not first.is_execution_compatible_with(changed_contract)
    assert "LONG-LIVED-SECRET" not in first.model_dump_json()
    assert RuntimeProfileBundle.load(RuntimeProfileBundle.export(first)) == first
    tampered = json.loads(RuntimeProfileBundle.export(first))
    tampered["model_name"] = "tampered"
    with pytest.raises(ValueError, match="integrity"):
        RuntimeProfileBundle.load(json.dumps(tampered))

    store = InMemoryRuntimeProfileStore()
    publisher = RuntimeProfilePublisher(compiler, store)
    published = await publisher.publish_model_profile(tenant_id="tenant-a", actor_id="admin-1")
    assert published == first
    catalog.instances["model-a"]["display_name"] = "changed draft"
    changed = await compiler.compile(tenant_id="tenant-a")
    assert changed.profile_version != first.profile_version
    assert (await store.active("tenant-a")) == first

    second = await compiler.compile(tenant_id="tenant-a", model_instance_id="model-b")
    await store.publish(second, actor_id="admin-1")
    assert (await store.active("tenant-a")) == second
    await store.rollback("tenant-a", first.profile_version, actor_id="admin-2")
    assert (await store.active("tenant-a")) == first
    await store.disable(first.profile_version, actor_id="admin-2")
    with pytest.raises(ValueError, match="disabled"):
        await store.get(first.profile_version)
    assert [entry["action"] for entry in store.audit] == ["publish", "publish", "rollback", "disable"]


def test_profile_rejects_cross_tenant_and_resolver_scopes_ephemeral_token() -> None:
    asyncio.run(_test_profile_rejects_cross_tenant_and_resolver_scopes_ephemeral_token())


async def _test_profile_rejects_cross_tenant_and_resolver_scopes_ephemeral_token() -> None:
    compiler = ModelProfileCompiler(FakeCatalog())
    with pytest.raises(ValueError, match="cross-tenant"):
        await compiler.compile(tenant_id="tenant-a", model_instance_id="model-foreign")

    snapshot = await compiler.compile(tenant_id="tenant-a", user_id="speaker-a")
    store = InMemoryRuntimeProfileStore()
    await store.publish(snapshot, actor_id="admin")
    tokens = ModelGatewayTokenService("step-3-test-signing-secret")
    resolver = RuntimeProfileResolver(store, tokens, gateway_url="http://127.0.0.1/internal/dsh/model/generate")
    payload = await resolver.resolve(snapshot.profile_version, tenant_id="tenant-a")
    claims = tokens.verify(str(payload["accessToken"]))
    assert claims.tenant_id == "tenant-a"
    assert claims.model_instance_id == "model-a"
    assert claims.user_id == "speaker-a"
    assert payload["modelInstanceId"] == "model-a"
    assert "LONG-LIVED-SECRET" not in json.dumps(payload)
    with pytest.raises(ValueError, match="cross-tenant"):
        await resolver.resolve(snapshot.profile_version, tenant_id="tenant-b")


def test_model_gateway_enforces_scope_maps_messages_and_usage() -> None:
    asyncio.run(_test_model_gateway_enforces_scope_maps_messages_and_usage())


@pytest.mark.parametrize("knowledge_only", [False, True])
def test_gateway_exposes_script_workspace_as_system_instruction(knowledge_only: bool) -> None:
    client = FakeClient()

    async def factory(*_args):
        return client

    async def run():
        tokens = ModelGatewayTokenService("step-3-test-signing-secret")
        claims = tokens.verify(tokens.issue(
            tenant_id="tenant-a", profile_version="profile-a", model_instance_id="model-a",
            user_id="speaker-a",
        ))
        request = ModelGatewayRequest(
            profileVersion="profile-a", modelInstanceId="model-a", provider="askai-model-gateway",
            model="deepseek-chat", system="enterprise system",
            messages=[{"role": "user", "content": "build a report"}],
            tools=[{"name": "run_script"}, {"name": "knowledge_search"}],
            knowledgeQaEnabled=knowledge_only,
        )
        gateway = ModelGatewayService(factory)
        await gateway.generate(request, claims)
        stream = await gateway.stream(request, claims)
        assert [event async for event in stream][-1]["type"] == "finish"

    asyncio.run(run())
    assert len(client.calls) == 2
    for messages, kwargs in client.calls:
        assert [message.role for message in messages] == [Role.SYSTEM, Role.USER]
        assert messages[1].content == "build a report"
        assert messages[0].content.startswith("enterprise system")
        tool_names = {tool["function"]["name"] for tool in kwargs["tools"]}
        if knowledge_only:
            assert "run_script" not in tool_names
            assert messages[0].content == "enterprise system"
        else:
            assert "run_script" in tool_names
            assert "root filesystem is read-only" in messages[0].content
            assert "context['work_dir']" in messages[0].content
            assert "context['output_dir']" in messages[0].content


def test_model_gateway_accounts_usage_to_signed_speaker(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, Any] = {}
    bindings = AsyncMock()
    bindings.find_one.return_value = {"active_turn": {"message_id": "turn-a"}}
    monkeypatch.setattr(reasoning, "get_db", lambda: {"agent_kernel_bindings": bindings})

    async def get_config(model_id: str, tenant_id: str) -> dict[str, Any]:
        assert (model_id, tenant_id) == ("model-a", "tenant-a")
        return {"id": model_id}

    def build_client(_config: dict[str, Any], **kwargs: Any) -> BaseLLMClient:
        captured.update(kwargs["output_spec"])
        return FakeClient()

    monkeypatch.setattr(model_gateway_service, "get_model_config", get_config)
    monkeypatch.setattr(model_gateway_service, "build_llm_client_from_config", build_client)
    tokens = ModelGatewayTokenService("step-3-test-signing-secret")
    claims = tokens.verify(tokens.issue(
        tenant_id="tenant-a", profile_version="profile-a", model_instance_id="model-a", user_id="speaker-a"
    ))
    request = ModelGatewayRequest(
        profileVersion="profile-a", modelInstanceId="model-a", provider="askai-model-gateway",
        model="deepseek-chat", messages=[{"role": "user", "content": "hello"}], sessionId="kernel-a",
    )
    asyncio.run(ModelGatewayService().generate(request, claims))
    bindings.find_one.assert_awaited_once()
    assert bindings.find_one.await_args.args[0] == {
        "kernel_session_id": "kernel-a",
        "tenant_id": "tenant-a",
        "current": True,
        "model_instance_id": "model-a",
        "active_turn.status": "running",
        "active_turn.turn_metadata.initiator_user_id": "speaker-a",
    }
    assert captured["message_id"] == "turn-a"
    assert captured["user_id"] == "speaker-a"
    assert captured["main_id"] == "tenant-a"


async def _test_model_gateway_enforces_scope_maps_messages_and_usage() -> None:
    client = FakeClient()

    async def factory(model_instance_id: str, tenant_id: str, _request: ModelGatewayRequest, user_id: str) -> BaseLLMClient:
        assert (model_instance_id, tenant_id, user_id) == ("model-a", "tenant-a", "speaker-a")
        return client

    token_service = ModelGatewayTokenService("step-3-test-signing-secret")
    claims = token_service.verify(
        token_service.issue(tenant_id="tenant-a", profile_version="profile-a", model_instance_id="model-a", user_id="speaker-a")
    )
    request = ModelGatewayRequest(
        profileVersion="profile-a",
        modelInstanceId="model-a",
        provider="askai-model-gateway",
        model="deepseek-chat",
        system="enterprise system",
        messages=[{"role": "user", "content": [{"type": "text", "text": "hello"}]}],
        maxTokens=123,
    )
    response = await ModelGatewayService(factory).generate(request, claims)
    assert response.text == "configured model answer"
    assert response.usage == {"inputTokens": 11, "outputTokens": 7}
    assert [message.role for message in client.calls[0][0]] == [Role.SYSTEM, Role.USER]
    assert client.calls[0][1]["max_tokens"] == 123

    async def collect_stream():
        stream = await ModelGatewayService(factory).stream(request, claims)
        return [event async for event in stream]

    events = await collect_stream()
    assert [event["type"] for event in events] == ["text-delta", "text-delta", "usage", "finish"]
    assert "".join(event.get("text", "") for event in events) == "configured model answer"

    wrong_model = request.model_copy(update={"modelInstanceId": "model-b"})
    with pytest.raises(ModelGatewayFailure, match="model scope mismatch"):
        await ModelGatewayService(factory).generate(wrong_model, claims)


@pytest.mark.parametrize(
    ("provider_error", "expected_code", "retryable"),
    [
        (RuntimeError("401 invalid API key"), "model_authentication_failed", False),
        (RuntimeError("429 rate limit"), "model_rate_limited", True),
        (RuntimeError("insufficient quota"), "model_quota_exhausted", False),
        (TimeoutError("timed out"), "model_timeout", True),
        (RuntimeError("context_length_exceeded"), "context_window_exceeded", False),
        (RuntimeError("maximum context length is 128000 tokens"), "context_window_exceeded", False),
    ],
)
def test_model_gateway_normalizes_provider_failures(
    provider_error: Exception,
    expected_code: str,
    retryable: bool,
) -> None:
    async def run() -> None:
        async def factory(_model: str, _tenant: str, _request: ModelGatewayRequest, _user_id: str) -> BaseLLMClient:
            return FakeClient(failure=provider_error)

        tokens = ModelGatewayTokenService("step-3-test-signing-secret")
        claims = tokens.verify(
            tokens.issue(tenant_id="tenant-a", profile_version="profile-a", model_instance_id="model-a")
        )
        request = ModelGatewayRequest(
            profileVersion="profile-a",
            modelInstanceId="model-a",
            provider="askai-model-gateway",
            model="deepseek-chat",
            messages=[{"role": "user", "content": "hello"}],
        )
        with pytest.raises(ModelGatewayFailure) as captured:
            await ModelGatewayService(factory).generate(request, claims)
        assert captured.value.code == expected_code
        assert captured.value.retryable is retryable

    asyncio.run(run())


def test_model_gateway_redacts_provider_secrets() -> None:
    message = ModelGatewayService._safe_message(RuntimeError("API key=provider-secret-value rejected"))
    assert "provider-secret-value" not in message
    assert "[REDACTED]" in message


def test_on_demand_runtime_profile_is_versioned_and_preserves_legacy_wire_shape(monkeypatch) -> None:
    async def run() -> None:
        compiler = ModelProfileCompiler(FakeCatalog())
        on_demand = False

        async def runtime_policy() -> bool:
            return on_demand

        monkeypatch.setattr("app.dsh_runtime.profile.compiler.uses_on_demand_runtime", runtime_policy)
        legacy = await compiler.compile(tenant_id="tenant-a", user_id="alice")
        assert "runtime_placement" not in json.loads(RuntimeProfileBundle.export(legacy))
        on_demand = True
        profile = await compiler.compile(tenant_id="tenant-a", user_id="alice")
        assert profile.profile_version != legacy.profile_version
        assert profile.runtime_placement == "enterprise-host"
        assert RuntimeProfileBundle.load(RuntimeProfileBundle.export(profile)) == profile
        assert profile.execution_payload() == legacy.execution_payload()
        store = InMemoryRuntimeProfileStore()
        await store.publish(profile, actor_id="alice")
        resolver = RuntimeProfileResolver(
            store, ModelGatewayTokenService("runtime-placement-test-secret"), gateway_url="http://model-gateway",
        )
        payload = await resolver.resolve(profile.profile_version, tenant_id="tenant-a")
        assert payload["subjectUserId"] == "alice"
        assert payload["runtimePlacement"] == "enterprise-host"

    asyncio.run(run())


def test_all_plugin_combinations_are_deferred_without_package_declarations(monkeypatch):
    class PluginCatalog:
        plugins = tuple({
            "installation_id": str(index), "name": name, "version": "1.0.0",
            "source_scope": "personal", "spec": name + "@1.0.0",
            "tool_names": ["lookup", "read"] if index == 1 else [],
            "deferred_tool_contracts": [],
            "client_modules": [{"id": name, "conversationView": True}],
            "skills": [{"name": "review"}], "commands": [{"name": "inspect"}],
        } for index, name in enumerate(("ui", "mixed", "legacy")))

        async def list_enabled(self, tenant_id, user_id):
            return self.plugins

    enabled = True

    async def policy():
        return enabled

    async def run():
        nonlocal enabled
        monkeypatch.setattr("app.dsh_runtime.profile.compiler.uses_on_demand_runtime", policy)
        compiler = ModelProfileCompiler(FakeCatalog(), plugin_catalog=PluginCatalog())
        scope = {"tenant_id": "tenant-a", "user_id": "alice"}
        lazy = await compiler.compile(**scope, conversation=True)
        assert lazy.plugins == ()
        assert len(lazy.deferred_plugins) == 3
        assert lazy.runtime_placement == "enterprise-host"
        assert RuntimeProfileBundle.load(RuntimeProfileBundle.export(lazy)) == lazy
        selected = await compiler.compile(**scope, selected_plugin_id="1")
        assert len(selected.plugins) == 1
        assert selected.plugins[0]["name"] == "mixed"
        assert selected.deferred_plugins == ()
        assert selected.runtime_placement == "legacy"
        with pytest.raises(PermissionError):
            await compiler.compile(**scope, selected_plugin_id="denied")
        enabled = False
        forced = await compiler.compile(**scope, conversation=True)
        assert len(forced.plugins) == 3
        assert forced.deferred_plugins == ()
        assert forced.runtime_placement == "legacy"

    asyncio.run(run())


def test_server_and_desktop_resolve_missing_context_window():
    async def run():
        compiler = ModelProfileCompiler(FakeCatalog())
        options = dict(tenant_id="tenant-a", user_id="member")
        explicit = await compiler.compile(**options, model_instance_id="model-a", local_workspace=True)
        legacy = await compiler.compile(**options, model_instance_id="model-b", local_workspace=True)
        server = await compiler.compile(**options, model_instance_id="model-b")
        assert explicit.context_window == 64_000
        assert legacy.context_window > 0
        assert server.context_window == legacy.context_window
        restored = server.model_copy(update={"context_window": 0})
        assert restored.host_payload(gateway_url="test", access_token="test")["contextWindow"] == server.context_window

    asyncio.run(run())
