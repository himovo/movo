"""Process-local composition root for the DSH runtime boundary."""

from __future__ import annotations

from pathlib import Path
import os
import secrets
from typing import Any

from app.enterprise_capabilities.availability import InternalToolAvailability, capability_available
from app.core.config import get_settings
from app.core.db import get_db
from app.dsh_runtime.bindings import KernelBindingRepository
from app.dsh_runtime.chat_service import DshChatService
from app.dsh_runtime.profile.attachment_transfer import SeedAttachmentTransfer
from app.dsh_runtime.presentation_profile import PresentationProfileProvisioner
from app.dsh_runtime.conversation import ConversationRepository
from app.dsh_runtime.events import KernelEventRepository
from app.dsh_runtime.events.turn_channel import TurnEventRegistry
from app.dsh_runtime.errors import DshRuntimeError
from app.dsh_runtime.gateway import DshAgentKernelGateway
from app.dsh_runtime.model_gateway.token import ModelGatewayTokenService
from app.dsh_runtime.tool_gateway.token import ToolGatewayTokenService
from app.dsh_runtime.profile.catalog import MongoModelCatalog
from app.dsh_runtime.profile.compiler import ModelProfileCompiler
from app.dsh_runtime.profile.tools import MongoToolCatalog, ToolProfileCompiler
from app.dsh_runtime.profile.skills import MongoSkillCatalog, SkillProfileCompiler
from app.dsh_runtime.profile.plugins import MongoPluginCatalog
from app.dsh_runtime.plugin_ui.service import PluginUiService
from app.dsh_runtime.plugin_management.repository import PluginInstallationRepository
from app.dsh_runtime.profile.resolver import RuntimeProfileResolver
from app.dsh_runtime.profile.service import RuntimeProfilePublisher
from app.dsh_runtime.profile.store import MongoRuntimeProfileStore
from app.dsh_runtime.runtime_coordinator import RuntimeCoordinator
from app.dsh_runtime.desktop_bootstrap import DesktopRuntimeBootstrapService
from app.dsh_runtime.desktop_binding import DesktopCodeBindingService
from app.dsh_runtime.transport import HttpKernelHostTransport
from app.dsh_runtime.turn_recovery import TurnTerminalRecovery
from app.enterprise_capabilities.tools import EnterpriseToolRepository, EnterpriseToolService
from app.enterprise_capabilities.evidence import ExecutionEvidenceRepository
from app.enterprise_capabilities.delivery import AuthoritativeDeliveryRepository
from app.enterprise_capabilities.runtime import InternalCapabilityCatalog, InternalCapabilityService
from app.enterprise_capabilities.runtime.adapters import build_default_registry
from app.governance.position_policy import MongoEmployeePolicyResolver
from app.governance.topic_admission import TopicAdmissionService
from app.services.presentation.execution import PresentationJobRepository
from app.product.extensions import get_product_extension
from app.dsh_runtime.context_usage import ContextUsageReader


class DshRuntimeApplication:
    KERNEL_VERSION = "0.1.0-rc.6"

    def __init__(self) -> None:
        self._transport: HttpKernelHostTransport | None = None
        self.steering_gateway: DshAgentKernelGateway | None = None
        self.chat: DshChatService | None = None
        self.context_usage: ContextUsageReader | None = None
        self.claim_recovery: TurnTerminalRecovery | None = None
        self.tools: EnterpriseToolService | None = None
        self.desktop_bootstrap: DesktopRuntimeBootstrapService | None = None
        self.desktop_bindings: DesktopCodeBindingService | None = None
        self.topic_admission: TopicAdmissionService | None = None
        self.plugin_ui: PluginUiService | None = None
        self.host_healthy = False

    async def start(self) -> None:
        settings = get_settings()
        db = get_db()
        self.topic_admission = TopicAdmissionService(
            db, audience_policy=get_product_extension().topic_rule_audience_policy,
        )
        secret = str(settings.DSH_MODEL_GATEWAY_SIGNING_SECRET or settings.ASKAI_ADMIN_JWT_SECRET or "")
        store = MongoRuntimeProfileStore()
        resolver = RuntimeProfileResolver(
            store,
            ModelGatewayTokenService(secret),
            gateway_url=settings.DSH_MODEL_GATEWAY_URL,
            tool_token_service=ToolGatewayTokenService(secret),
            tool_gateway_url=settings.DSH_TOOL_GATEWAY_URL,
            bundle_gateway_url=settings.DSH_TOOL_GATEWAY_URL.removesuffix("/tools") + "/skill-bundles",
            plugin_gateway_url=settings.DSH_TOOL_GATEWAY_URL.removesuffix("/tools") + "/plugin-archives",
        )
        self._transport = HttpKernelHostTransport(
            settings.DSH_RUNTIME_HOST_URL,
            timeout_seconds=settings.DSH_RUNTIME_HTTP_TIMEOUT_SECONDS,
            # A full tenant Profile can take longer than the transport's
            # default minute to boot when many Skills and plugins are present.
            startup_timeout_seconds=300,
            access_token=settings.DSH_RUNTIME_HOST_TOKEN,
        )
        try:
            health = await self._transport.request("GET", "/health")
            self.host_healthy = health.get("ok") is True and health.get("kernel") == "dsh"
        except DshRuntimeError:
            self.host_healthy = False
        gateway = DshAgentKernelGateway(
            self._transport,
            kernel_version=self.KERNEL_VERSION,
            profile_resolver=resolver,
        )
        self.steering_gateway = gateway
        conversations = ConversationRepository(db)
        bindings = KernelBindingRepository(db)
        events = KernelEventRepository(db)
        turn_events = TurnEventRegistry(events)
        tool_repository = EnterpriseToolRepository()
        presentation_jobs = PresentationJobRepository()
        internal_catalog = InternalCapabilityCatalog()
        employee_policy = MongoEmployeePolicyResolver()
        internal_capabilities = InternalCapabilityService(build_default_registry(), availability=capability_available)
        await store.ensure_indexes()
        await PluginInstallationRepository().ensure_indexes()
        await conversations.ensure_indexes()
        await bindings.ensure_indexes()
        await events.ensure_indexes()
        await tool_repository.ensure_indexes()
        await presentation_jobs.ensure_indexes()
        await presentation_jobs.recover_running()
        execution_evidence = ExecutionEvidenceRepository()
        authoritative_deliveries = AuthoritativeDeliveryRepository()
        await authoritative_deliveries.ensure_indexes()
        self.tools = EnterpriseToolService(
            tool_repository,
            store,
            internal_capabilities,
            turn_events=turn_events,
            execution_evidence=execution_evidence,
            authoritative_deliveries=authoritative_deliveries,
            employee_policy=employee_policy,
            presentation_jobs=presentation_jobs,
        )
        publisher = RuntimeProfilePublisher(
            ModelProfileCompiler(
                MongoModelCatalog(),
                ToolProfileCompiler(
                    MongoToolCatalog(), internal_catalog, employee_policy,
                    internal_availability=InternalToolAvailability(),
                ),
                SkillProfileCompiler(MongoSkillCatalog()),
                get_product_extension().model_access_policy,
                MongoPluginCatalog(),
                agent_presentation_resolver=get_product_extension().agent_presentation_resolver,
            ),
            store,
        )
        self.desktop_bootstrap = DesktopRuntimeBootstrapService(publisher, resolver)
        self.desktop_bindings = DesktopCodeBindingService(
            conversations, bindings, publisher, kernel_version=self.KERNEL_VERSION
        )
        runtime_storage_root = (
            Path(settings.DSH_RUNTIME_STORAGE_ROOT)
            if settings.DSH_RUNTIME_STORAGE_ROOT
            else Path(__file__).resolve().parents[2] / "dsh" / "storage"
        )
        coordinator = RuntimeCoordinator(
            gateway, bindings,
            events=events,
            presentation_profile=PresentationProfileProvisioner(runtime_storage_root),
            attachment_transfer=SeedAttachmentTransfer(
                runtime_storage_root,
                workspace_root=Path(os.environ.get("MOVO_SANDBOX_WORKSPACE_ROOT", "/workspaces"))
                if os.environ.get("MOVO_SANDBOX_MANAGER_URL", "").strip() else None,
            ),
        )
        self.context_usage = ContextUsageReader(bindings=bindings, coordinator=coordinator, gateway=gateway)
        self.plugin_ui = PluginUiService(
            publisher=publisher, coordinator=coordinator,
            runtime_host_url=settings.DSH_RUNTIME_HOST_URL,
            runtime_host_token=settings.DSH_RUNTIME_HOST_TOKEN,
            signing_secret=secret or settings.DSH_RUNTIME_HOST_TOKEN or secrets.token_urlsafe(48),
        )
        self.chat = DshChatService(
            gateway=gateway,
            coordinator=coordinator,
            conversations=conversations,
            bindings=bindings,
            events=events,
            profiles=publisher,
            kernel_version=self.KERNEL_VERSION,
            turn_events=turn_events,
            execution_evidence=execution_evidence,
            authoritative_deliveries=authoritative_deliveries,
            topic_admission=self.topic_admission,
        )
        # Process-restart recovery (T3): sweep orphaned durable claims after
        # DshChatService exists (so the single gateway's in-process session
        # registry is the one restore() rehydrates) and before start()
        # returns to main.py's startup event, so a restart after a claim
        # commit resolves instead of returning a permanent 409.
        self.claim_recovery = TurnTerminalRecovery(
            gateway=gateway,
            conversations=conversations,
            bindings=bindings,
            events=events,
            profiles=publisher,
            authoritative_deliveries=authoritative_deliveries,
            coordinator=coordinator,
        )
        await self.claim_recovery.reconcile_all_active_claims()

    async def stop(self) -> None:
        if self.plugin_ui is not None:
            await self.plugin_ui.close()
        if self.chat is not None:
            await self.chat.shutdown()
        if self._transport is not None:
            await self._transport.close()
        self.steering_gateway = None
        self.chat = None
        self.claim_recovery = None
        self.tools = None
        self.desktop_bootstrap = None
        self.desktop_bindings = None
        self.topic_admission = None
        self.plugin_ui = None
        self._transport = None
        self.host_healthy = False

    async def probe_host(self) -> bool:
        if self._transport is None:
            self.host_healthy = False
            return False
        try:
            health = await self._transport.request("GET", "/health")
            self.host_healthy = health.get("ok") is True and health.get("kernel") == "dsh"
        except DshRuntimeError:
            self.host_healthy = False
        return self.host_healthy

    def require_chat(self) -> DshChatService:
        if self.chat is None:
            raise RuntimeError("DSH Runtime Application is not started")
        return self.chat

    def require_plugin_ui(self) -> PluginUiService:
        if self.plugin_ui is None:
            raise RuntimeError("DSH Plugin UI is not started")
        return self.plugin_ui

    def require_transport(self) -> HttpKernelHostTransport:
        if self._transport is None:
            raise RuntimeError("DSH Runtime Application is not started")
        return self._transport

    def require_topic_admission(self) -> TopicAdmissionService:
        if self.topic_admission is None:
            raise RuntimeError("DSH Runtime Application is not started")
        return self.topic_admission

    def require_tools(self) -> EnterpriseToolService:
        if self.tools is None:
            raise RuntimeError("DSH Tool Gateway is not started")
        return self.tools

    def require_desktop_bootstrap(self) -> DesktopRuntimeBootstrapService:
        if self.desktop_bootstrap is None:
            raise RuntimeError("DSH Desktop bootstrap service is not started")
        return self.desktop_bootstrap

    def require_desktop_bindings(self) -> DesktopCodeBindingService:
        if self.desktop_bindings is None:
            raise RuntimeError("DSH Desktop binding service is not started")
        return self.desktop_bindings


dsh_runtime_application = DshRuntimeApplication()
