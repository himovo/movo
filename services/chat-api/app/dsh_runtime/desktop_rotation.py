"""A desktop successor can replace only its owner's current idle binding."""
from pydantic import BaseModel, ConfigDict, Field
from .bindings import BindingReplacementConflict


class DesktopSuccessor(BaseModel):
    model_config = ConfigDict(extra="forbid")
    previous_binding_id: str = Field(min_length=1, max_length=256)
    kernel_session_id: str = Field(pattern=r"^dsh-(native|code)-[a-f0-9-]{36}$")
    workspace_id: str | None = Field(default=None, min_length=1, max_length=256)
    model_instance_id: str = Field(min_length=1, max_length=256)


async def rotate_desktop(service, bootstrap, *, tenant_id, user_id, conversation_id, request, authorize):
    successor = request.successor
    current = await service.resolve(tenant_id=tenant_id, user_id=user_id,
                                    device_id=request.device_id, conversation_id=conversation_id)
    if not current or current["binding_id"] != successor.previous_binding_id:
        raise ValueError("Desktop conversation changed during preparation")
    if (current.get("active_turn") or {}).get("status") == "running":
        raise ValueError("Conversation is busy")
    preset = current.get("preset_id") or "code"
    await authorize(tenant_id, user_id, preset, None)
    native = preset == "askai-desktop-native"
    if (preset not in ("code", "askai-desktop-native") or
            successor.kernel_session_id.startswith("dsh-native-") != native or
            bool(successor.workspace_id) == native):
        raise ValueError("Desktop execution boundary mismatch")
    prepared = await bootstrap.prepare(tenant_id=tenant_id, user_id=user_id,
                                     model_instance_id=successor.model_instance_id,
                                     local_workspace=True)
    if prepared.profile_version != request.profile_version or prepared.model_instance_id != successor.model_instance_id:
        raise ValueError("Desktop policy changed during preparation")
    fields = ("source_workspace_id", "git_branch", "source_ref", "base_commit",
              "detached_head", "execution_mode", "worktree")
    try:
        row = await service.replace(
            tenant_id=tenant_id, user_id=user_id, conversation_id=conversation_id,
            device_id=request.device_id, execution_location="desktop", preset_id=preset,
            profile_version=prepared.profile_version, model_instance_id=prepared.model_instance_id,
            kernel_session_id=successor.kernel_session_id, runtime_id=request.runtime_id,
            dsh_workspace_id=successor.workspace_id, replaces_binding_id=current["binding_id"],
            **{field: current.get(field) for field in fields},
        )
    except BindingReplacementConflict as exc:
        raise ValueError("Conversation is busy or has changed") from exc
    return {"binding_id": row["binding_id"], "runtime_id": request.runtime_id}
