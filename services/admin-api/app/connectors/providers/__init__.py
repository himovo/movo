from __future__ import annotations

from app.product.extensions import get_admin_product_extension
from ..registry import connector_registry
from .dingtalk_provider import DINGTALK_DEFINITION, DingTalkConnectorAdapter
from .feishu_provider import FEISHU_DEFINITION, FeishuConnectorAdapter
from .wecom_provider import WECOM_DEFINITION, WeComConnectorAdapter


def register_builtin_connectors() -> None:
    for definition, adapter_cls in (
        (FEISHU_DEFINITION, FeishuConnectorAdapter),
        (DINGTALK_DEFINITION, DingTalkConnectorAdapter),
        (WECOM_DEFINITION, WeComConnectorAdapter),
    ):
        if connector_registry.get(definition.provider) is None:
            connector_registry.register(adapter_cls())
    for ext_provider in get_admin_product_extension().connector_providers:
        provider_key = getattr(getattr(ext_provider, "definition", None), "provider", "")
        if provider_key and connector_registry.get(provider_key) is None:
            connector_registry.register(ext_provider)


register_builtin_connectors()

__all__ = [
    "DINGTALK_DEFINITION",
    "DingTalkConnectorAdapter",
    "FEISHU_DEFINITION",
    "FeishuConnectorAdapter",
    "WECOM_DEFINITION",
    "WeComConnectorAdapter",
    "register_builtin_connectors",
]
