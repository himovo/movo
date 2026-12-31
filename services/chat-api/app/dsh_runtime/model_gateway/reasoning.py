"""Resolve the active speaker's turn identity and approved model options."""
from app.core.db import get_db
from ..bindings.repository import KernelBindingRepository


async def resolve_turn_config(
    config: dict, tenant: str, user: str, session: str | None, model: str, *, metadata: dict | None = None,
) -> tuple[dict, str]:
    if not session or not user:
        return config, ""
    # Snapshot the turn before streaming. The binding may have advanced by
    # the time the usage record is written.
    binding = await get_db()[KernelBindingRepository.COLLECTION].find_one(
        {"kernel_session_id": session, "tenant_id": tenant, "current": True,
         "model_instance_id": model, "active_turn.status": "running",
         "active_turn.turn_metadata.initiator_user_id": user},
        {"_id": 0, "active_turn.message_id": 1, "active_turn.turn_metadata.reasoning_level": 1,
         "active_turn.turn_metadata.source": 1, "active_turn.turn_metadata.local_attachments": 1},
    )
    turn = (binding or {}).get("active_turn") or {}
    message_id = str(turn.get("message_id") or "").strip()
    turn_meta = turn.get("turn_metadata") or {}
    if metadata is not None and turn_meta.get("source") == "desktop_dsh_code":
        metadata["desktop_code"] = True
        metadata["local_attachments"] = turn_meta.get("local_attachments") is True
    level = turn_meta.get("reasoning_level")
    choices = (config.get("reasoning") or {}).get("choices") or {}
    if not isinstance(level, str) or level not in choices:
        return config, message_id
    return {**config, "reasoning": {"body": choices[level]}}, message_id
