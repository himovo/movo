from __future__ import annotations

from .contracts import ConnectorDefinition, ConnectorProviderAdapter


class ConnectorRegistry:
    """In-process registry for capability-driven external application connectors."""

    def __init__(self) -> None:
        self._adapters: dict[str, ConnectorProviderAdapter] = {}

    def register(self, adapter: ConnectorProviderAdapter) -> None:
        provider = adapter.definition.provider.strip().lower()
        if not provider:
            raise ValueError("Connector provider identifier is required")
        self._adapters[provider] = adapter

    def get(self, provider: str) -> ConnectorProviderAdapter | None:
        return self._adapters.get(str(provider or "").strip().lower())

    def require(self, provider: str) -> ConnectorProviderAdapter:
        adapter = self.get(provider)
        if adapter is None:
            raise LookupError(f"Unsupported connector provider: {provider}")
        return adapter

    def list_definitions(self) -> list[ConnectorDefinition]:
        return [adapter.definition for adapter in self._adapters.values()]


connector_registry = ConnectorRegistry()
