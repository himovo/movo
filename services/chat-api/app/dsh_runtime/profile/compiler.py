"""Deterministic compiler from mutable admin rows to an immutable profile."""

from __future__ import annotations

import asyncio
import hashlib
import json
from typing import Any

from app.context_engine.model_capacity import resolve_capacity
from app.execution_isolation.runtime_policy import uses_on_demand_runtime
from app.dsh_runtime.presentation_prompt import PRESENTATION_VERSION

from .catalog import ModelCatalog, UnavailableModel
from .skills.selection import SelectedSkillError
from .models import RuntimeProfileSnapshot
from .tools import ToolProfileCompiler
from .skills import SkillProfileCompiler
from .plugins import MongoPluginCatalog, plugin_versions


class ModelProfileCompiler:
    def __init__(
        self,
        catalog: ModelCatalog,
        tool_compiler: ToolProfileCompiler | None = None,
        skill_compiler: SkillProfileCompiler | None = None,
        model_access_policy: Any | None = None,
        plugin_catalog: MongoPluginCatalog | None = None,
        agent_presentation_resolver: Any | None = None,
    ) -> None:
        self._catalog = catalog
        self._tool_compiler = tool_compiler
        self._skill_compiler = skill_compiler
        self._model_access_policy = model_access_policy
        self._plugin_catalog = plugin_catalog
        self._agent_presentation_resolver = agent_presentation_resolver

    async def compile(
        self,
        *,
        tenant_id: str,
        user_id: str = "",
        model_instance_id: str | None = None,
        conversation: bool = False,
        local_workspace: bool = False,
        selected_plugin_id: str = "",
        required_skill_id: str = "",
    ) -> RuntimeProfileSnapshot:
        authorized_model_id = model_instance_id
        if self._model_access_policy is not None and user_id:
            authorized_model_id = await self._model_access_policy.resolve_model_id(
                main_id=tenant_id,
                user_id=user_id,
                model_id=model_instance_id,
                capability="chat",
            )
        instance, provider = await self._catalog.resolve(tenant_id, authorized_model_id)
        self._validate(instance, provider, tenant_id)
        raw_capabilities = instance.get("capabilities", [])
        if isinstance(raw_capabilities, str):
            raw_capabilities = [raw_capabilities]
        capabilities = tuple(sorted({str(value) for value in raw_capabilities if str(value)}))

        async def compile_tools_and_skills():
            tools = await self._tool_compiler.compile(tenant_id=tenant_id, user_id=user_id) if self._tool_compiler else ()
            skills = await self._skill_compiler.compile(
                tenant_id=tenant_id, user_id=user_id, tools=tools,
                **({"required_skill_id": required_skill_id} if required_skill_id else {}),
            ) if self._skill_compiler else None
            if required_skill_id and not (skills and any(s.source_id == required_skill_id for s in skills.skills)):
                raise SelectedSkillError()
            return tools, skills

        async def load_plugins():
            return await self._plugin_catalog.list_enabled(tenant_id, user_id) if self._plugin_catalog else ()

        (tools, skill_profile), plugins = await asyncio.gather(compile_tools_and_skills(), load_plugins())
        on_demand = bool(user_id) and await uses_on_demand_runtime()
        selected_plugin = None
        if selected_plugin_id:
            selected_plugin = next((p for p in plugins if p["installation_id"] == selected_plugin_id), None)
            if selected_plugin is None:
                raise PermissionError("Selected plugin is unavailable")
        deferred_plugins = plugins if conversation and on_demand and selected_plugin is None else ()
        if selected_plugin is not None:
            plugins = (selected_plugin,)
        elif conversation and on_demand:
            plugins = ()
        plugins = tuple({key: value for key, value in plugin.items()
                         if key not in {"standalone_ui_candidate", "deferred_tool_contracts"}}
                        for plugin in plugins)
        presentation = await self._agent_presentation_resolver(tenant_id) if self._agent_presentation_resolver else None
        output_limit = int((instance.get("settings") or {}).get("max_output_tokens") or 0)
        capacity = resolve_capacity(instance["model_name"], instance.get("max_context_tokens"), output_limit)
        payload: dict[str, Any] = {
            "schema_version": "askai.runtime-profile.v1",
            "presentation_version": PRESENTATION_VERSION,
            "tenant_id": tenant_id,
            "subject_user_id": user_id,
            "model_source_tenant_id": str(instance.get("main_id")),
            "model_instance_id": str(instance.get("_id")),
            "provider_id": str(provider.get("_id")),
            "provider_type": str(provider.get("provider_type") or "openai_compatible"),
            "provider_name": str(provider.get("name") or provider.get("code") or "model-provider"),
            "model_name": str(instance.get("model_name") or "").strip(),
            "display_name": str(instance.get("display_name") or instance.get("model_name") or "").strip(),
            "capabilities": capabilities,
            "context_window": capacity.tokens,
            "max_output_tokens": output_limit,
            "tool_versions": tuple(item.version for item in tools),
            "tools": tuple(item.model_dump(mode="json") for item in tools),
            "skills": tuple(item.model_dump(mode="json") for item in (skill_profile.skills if skill_profile else ())),
            "writing_styles": tuple(item.model_dump(mode="json") for item in (skill_profile.writing_styles if skill_profile else ())),
            "skill_versions": tuple(item.version for item in (skill_profile.skills if skill_profile else ())),
            "workflow_versions": tuple(
                item.version for item in (skill_profile.skills if skill_profile else ()) if item.kind == "workflow"
            ),
        }
        # Server placement policy must not restrict a desktop workspace session.
        if not plugins and on_demand and not local_workspace:
            payload["runtime_placement"] = "enterprise-host"
        if deferred_plugins:
            payload["deferred_plugins"] = deferred_plugins
        if plugins:
            payload["plugins"] = plugins
            payload["plugin_versions"] = plugin_versions(plugins)
        if presentation:
            agent_name = str(presentation.get("name") or "").strip()
            if agent_name:
                payload["agent_name"] = agent_name[:80]
        content_hash = self.content_hash(payload)
        return RuntimeProfileSnapshot(
            **payload,
            content_hash=content_hash,
            profile_version=f"rp-{content_hash[:24]}",
        )

    @staticmethod
    def content_hash(payload: dict[str, Any]) -> str:
        canonical = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    @staticmethod
    def _validate(instance: dict[str, Any], provider: dict[str, Any], tenant_id: str) -> None:
        if str(instance.get("main_id")) != tenant_id:
            raise ValueError("cross-tenant model access is forbidden")
        if instance.get("status") != "active":
            raise UnavailableModel("model instance is disabled")
        if provider.get("status", "active") != "active":
            raise UnavailableModel("model provider is disabled")
        raw_capabilities = instance.get("capabilities", [])
        if isinstance(raw_capabilities, str):
            raw_capabilities = [raw_capabilities]
        capabilities = {str(value) for value in raw_capabilities}
        if not capabilities.intersection({"chat", "text"}):
            raise UnavailableModel("model instance has no chat capability")
        if not str(instance.get("model_name") or "").strip():
            raise UnavailableModel("model name is empty")
