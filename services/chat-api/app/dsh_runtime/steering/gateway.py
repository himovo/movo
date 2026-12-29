"""Discover an existing agent without resuming or rotating its Session."""

from app.dsh_runtime.runtime_coordinator import RuntimeCoordinator
from .access import Conflict


async def dispatch(gateway, binding, method, body, steering_id=None):
    if gateway is None:
        raise Conflict("runtime_unavailable")
    sid = binding["kernel_session_id"]
    if not gateway.is_attached(sid):
        tenant, profile = binding["tenant_id"], binding["profile_version"]
        runtime = await gateway.discover_runtime(
            tenant_id=tenant, profile_version=profile,
            isolation_key=RuntimeCoordinator.isolation_key(tenant, profile),
        )
        if not runtime or runtime.runtime_id != binding["runtime_id"]:
            raise Conflict("runtime_changed")
        gateway.attach_session(
            runtime_id=runtime.runtime_id, session_id=sid, conversation_id=binding["conversation_id"],
            profile_version=profile, model_instance_id=binding["model_instance_id"],
            preset_id=binding.get("preset_id") or "askai-enterprise", workspace_id=binding.get("dsh_workspace_id"),
            cursor_floor=int(binding.get("event_cursor") or 0),
        )
    return await gateway.steering(sid, binding["runtime_id"], method, body, steering_id)
