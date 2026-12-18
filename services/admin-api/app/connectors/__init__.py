"""Capability-driven external identity, directory, and bot connector framework."""

from .contracts import (
    ConnectionTestResult,
    ConnectorCapability,
    ConnectorCategory,
    ConnectorDefinition,
    ConnectorFieldOption,
    ConnectorFieldSchema,
    ConnectorProviderAdapter,
    DirectorySnapshot,
    ExternalDepartmentRecord,
    ExternalUserRecord,
)
from .registry import ConnectorRegistry, connector_registry

__all__ = [
    "ConnectionTestResult",
    "ConnectorCapability",
    "ConnectorCategory",
    "ConnectorDefinition",
    "ConnectorFieldOption",
    "ConnectorFieldSchema",
    "ConnectorProviderAdapter",
    "ConnectorRegistry",
    "DirectorySnapshot",
    "ExternalDepartmentRecord",
    "ExternalUserRecord",
    "connector_registry",
]
