"""Read native context measurements through the existing conversation binding."""

import asyncio
import logging
from typing import Any


async def capture_usage(gateway, bindings, binding, message_id):
    """Only sample an already executing session. Bound the wait for optional metrics."""
    try:
        usage = await asyncio.wait_for(gateway.context_usage(binding["kernel_session_id"]), timeout=1)
        if isinstance(usage, dict) and usage.get("available"):
            await asyncio.wait_for(bindings.save_context_usage(binding["binding_id"], message_id, usage), timeout=1)
    except Exception:
        logging.getLogger(__name__).debug("Context measurement unavailable", exc_info=True)


class ContextUsageReader:
    def __init__(self, *, bindings, coordinator, gateway) -> None:
        self._bindings = bindings

    async def read(self, conversation_id: str, *, tenant_id: str, user_id: str) -> dict[str, Any]:
        binding = await self._bindings.current(conversation_id, tenant_id=tenant_id, user_id=user_id)
        if not binding:
            return {"available": False, "reason": "no_runtime_session"}
        usage = binding.get("context_usage") or {"available": False, "reason": "runtime_unavailable"}
        current = await self._bindings.current(conversation_id, tenant_id=tenant_id, user_id=user_id)
        if not current or current["binding_id"] != binding["binding_id"]:
            return {"available": False, "reason": "binding_changed"}
        return {**usage, "modelInstanceId": str(binding.get("model_instance_id") or "")}
