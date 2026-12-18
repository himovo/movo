from __future__ import annotations

import asyncio
import inspect
from typing import Any, Protocol

from app.product.extensions import get_product_extension
from .dingtalk.api_client import DingTalkRuntimeClient
from .dingtalk.bot_handler import DingTalkBotHandler
from .dingtalk.stream_client import DingTalkStreamWorker
from .feishu.api_client import DEFAULT_FEISHU_DOMAIN, FeishuRuntimeClient
from .feishu.bot_handler import FeishuBotHandler
from .feishu.ws_client import FeishuLongConnectionWorker
from .models import ExternalPrincipal
from .store import decrypt_connector_secrets
from .wecom.aibot_ws import WeComAiBotWsWorker
from .wecom.api_client import WeComRuntimeClient
from .wecom.bot_handler import WeComBotHandler


class RuntimeSsoProviderAdapter(Protocol):
    provider: str

    def build_authorize_url(self, connector: dict[str, Any], redirect_uri: str, state: str) -> str: ...

    async def exchange_code(self, connector: dict[str, Any], code: str) -> ExternalPrincipal: ...


class RuntimeBotProviderAdapter(Protocol):
    provider: str

    def create_ws_task(self, connector: dict[str, Any], secrets: dict[str, str]) -> asyncio.Task[None] | None: ...


async def invoke_build_authorize_url(
    adapter: Any,
    connector: dict[str, Any],
    redirect_uri: str,
    state: str,
    context: dict[str, Any] | None = None,
) -> str:
    fn = adapter.build_authorize_url
    if "context" in inspect.signature(fn).parameters:
        res = fn(connector, redirect_uri, state, context=context or {})
    else:
        res = fn(connector, redirect_uri, state)
    if inspect.isawaitable(res):
        return await res
    return str(res)


async def invoke_exchange_code(
    adapter: Any,
    connector: dict[str, Any],
    code: str,
    context: dict[str, Any] | None = None,
) -> ExternalPrincipal:
    fn = adapter.exchange_code
    if "context" in inspect.signature(fn).parameters:
        return await fn(connector, code, context=context or {})
    return await fn(connector, code)


class FeishuRuntimeProvider:
    provider = "feishu"

    def _client(self, connector: dict[str, Any], secrets: dict[str, str] | None = None) -> FeishuRuntimeClient:
        cfg = dict(connector.get("config") or {})
        resolved_secrets = secrets if secrets is not None else decrypt_connector_secrets(connector)
        app_id = str(cfg.get("app_id") or "").strip()
        app_secret = str(resolved_secrets.get("app_secret") or "").strip()
        domain = str(cfg.get("domain") or DEFAULT_FEISHU_DOMAIN).strip()
        if not app_id or not app_secret:
            raise ValueError("Missing Feishu credentials")
        return FeishuRuntimeClient(app_id=app_id, app_secret=app_secret, domain=domain)

    def build_authorize_url(self, connector: dict[str, Any], redirect_uri: str, state: str) -> str:
        return self._client(connector).build_authorize_url(redirect_uri, state)

    async def exchange_code(self, connector: dict[str, Any], code: str) -> ExternalPrincipal:
        return await self._client(connector).exchange_code_for_principal(code)

    def create_ws_task(self, connector: dict[str, Any], secrets: dict[str, str]) -> asyncio.Task[None] | None:
        try:
            client = self._client(connector, secrets)
        except ValueError:
            return None
        handler = FeishuBotHandler(connector, client)
        worker = FeishuLongConnectionWorker(
            connector_id=str(connector["_id"]),
            client=client,
            on_event=handler.handle_event,
        )
        return asyncio.create_task(worker.run_forever())


class DingTalkRuntimeProvider:
    provider = "dingtalk"

    def _client(self, connector: dict[str, Any], secrets: dict[str, str] | None = None) -> DingTalkRuntimeClient:
        cfg = dict(connector.get("config") or {})
        resolved_secrets = secrets if secrets is not None else decrypt_connector_secrets(connector)
        client_id = str(cfg.get("client_id") or "").strip()
        client_secret = str(resolved_secrets.get("client_secret") or "").strip()
        if not client_id or not client_secret:
            raise ValueError("Missing DingTalk credentials")
        return DingTalkRuntimeClient(
            client_id=client_id,
            client_secret=client_secret,
            corp_id=str(cfg.get("corp_id") or "").strip(),
            robot_code=str(cfg.get("robot_code") or "").strip(),
            card_template_id=str(cfg.get("card_template_id") or "").strip(),
        )

    def build_authorize_url(self, connector: dict[str, Any], redirect_uri: str, state: str) -> str:
        return self._client(connector).build_authorize_url(redirect_uri, state)

    async def exchange_code(
        self,
        connector: dict[str, Any],
        code: str,
        *,
        context: dict[str, Any] | None = None,
    ) -> ExternalPrincipal:
        has_state = bool(str((context or {}).get("state") or "").strip())
        return await self._client(connector).exchange_code_for_principal(code, is_oauth_flow=has_state)

    def create_ws_task(self, connector: dict[str, Any], secrets: dict[str, str]) -> asyncio.Task[None] | None:
        try:
            client = self._client(connector, secrets)
        except ValueError:
            return None
        handler = DingTalkBotHandler(connector, client)
        worker = DingTalkStreamWorker(
            connector_id=str(connector["_id"]),
            client=client,
            on_event=handler.handle_event,
        )
        return asyncio.create_task(worker.run_forever())


class WeComRuntimeProvider:
    provider = "wecom"

    def _client(self, connector: dict[str, Any], secrets: dict[str, str] | None = None) -> WeComRuntimeClient:
        cfg = dict(connector.get("config") or {})
        resolved_secrets = secrets if secrets is not None else decrypt_connector_secrets(connector)
        corp_id = str(cfg.get("corp_id") or "").strip()
        agent_id = str(cfg.get("agent_id") or "").strip()
        corp_secret = str(resolved_secrets.get("corp_secret") or "").strip()
        contact_secret = str(resolved_secrets.get("contact_secret") or "").strip()
        if not corp_id or not corp_secret:
            raise ValueError("Missing WeCom credentials")
        return WeComRuntimeClient(
            corp_id=corp_id,
            agent_id=agent_id,
            corp_secret=corp_secret,
            contact_secret=contact_secret,
        )

    def build_authorize_url(
        self,
        connector: dict[str, Any],
        redirect_uri: str,
        state: str,
        *,
        context: dict[str, Any] | None = None,
    ) -> str:
        user_agent = str((context or {}).get("user_agent") or "")
        return self._client(connector).build_authorize_url(redirect_uri, state, user_agent=user_agent)

    async def exchange_code(self, connector: dict[str, Any], code: str) -> ExternalPrincipal:
        return await self._client(connector).exchange_code_for_principal(code)

    def create_ws_task(self, connector: dict[str, Any], secrets: dict[str, str]) -> asyncio.Task[None] | None:
        cfg = dict(connector.get("config") or {})
        aibot_id = str(cfg.get("aibot_id") or "").strip()
        aibot_secret = str(secrets.get("aibot_secret") or "").strip()
        if not aibot_id or not aibot_secret:
            return None
        corp_id = str(cfg.get("corp_id") or "").strip()
        agent_id = str(cfg.get("agent_id") or "").strip()
        corp_secret = str(secrets.get("corp_secret") or "").strip()
        contact_secret = str(secrets.get("contact_secret") or "").strip()
        client = WeComRuntimeClient(
            corp_id=corp_id,
            agent_id=agent_id,
            corp_secret=corp_secret,
            contact_secret=contact_secret,
        )
        handler = WeComBotHandler(connector, client)
        worker = WeComAiBotWsWorker(
            connector_id=str(connector["_id"]),
            bot_id=aibot_id,
            secret=aibot_secret,
            on_event=handler.handle_aibot_event,
        )
        return asyncio.create_task(worker.run_forever())


class RuntimeConnectorRegistry:
    """Registry for community collaboration connectors and enterprise IAM extension adapters."""

    def __init__(self) -> None:
        self._sso: dict[str, RuntimeSsoProviderAdapter] = {}
        self._bot: dict[str, RuntimeBotProviderAdapter] = {}
        self._extensions_loaded = False

    def register_sso(self, adapter: Any) -> None:
        self._sso[adapter.provider.strip().lower()] = adapter

    def register_bot(self, adapter: Any) -> None:
        self._bot[adapter.provider.strip().lower()] = adapter

    def _ensure_extensions(self) -> None:
        if self._extensions_loaded:
            return
        ext = get_product_extension()
        for item in ext.sso_providers:
            key = str(getattr(item, "provider", "") or "").strip().lower()
            if key and key not in self._sso:
                self._sso[key] = item
        for item in ext.bot_providers:
            key = str(getattr(item, "provider", "") or "").strip().lower()
            if key and key not in self._bot:
                self._bot[key] = item
        self._extensions_loaded = True

    def get_sso(self, provider: str) -> Any | None:
        self._ensure_extensions()
        return self._sso.get(str(provider or "").strip().lower())

    def get_bot(self, provider: str) -> Any | None:
        self._ensure_extensions()
        return self._bot.get(str(provider or "").strip().lower())


runtime_connector_registry = RuntimeConnectorRegistry()
for _builtin in (FeishuRuntimeProvider(), DingTalkRuntimeProvider(), WeComRuntimeProvider()):
    runtime_connector_registry.register_sso(_builtin)
    runtime_connector_registry.register_bot(_builtin)
