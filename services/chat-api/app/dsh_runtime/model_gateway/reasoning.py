"""Resolve only administrator-approved request options for the active speaker."""
from app.core.db import get_db
from ..bindings.repository import KernelBindingRepository


async def apply_turn_reasoning(config: dict, tenant: str, user: str, session: str | None, model: str) -> dict:
    choices = (config.get("reasoning") or {}).get("choices")
    if not choices or not session or not user:
        return config
    binding = await get_db()[KernelBindingRepository.COLLECTION].find_one(
        {"kernel_session_id": session, "tenant_id": tenant, "current": True,
         "model_instance_id": model, "active_turn.status": "running",
         "active_turn.turn_metadata.initiator_user_id": user},
        {"_id": 0, "active_turn.turn_metadata.reasoning_level": 1},
    )
    level = (binding or {}).get("active_turn", {}).get("turn_metadata", {}).get("reasoning_level")
    if not isinstance(level, str) or level not in choices:
        return config
    return {**config, "reasoning": {"body": choices[level]}}
