"""Owner-only, server-side branches of ordinary DSH conversations."""
from app.core.db import get_db
from .errors import DshSessionMissingError
from app.memory.learning import private


def deferred_side_options(session):
    recovery = session.get("side_recovery")
    if not recovery or not session.get("side_origin"):
        return {}
    return dict(side=True, needs_history_reference=True,
                seed_runtime_id=recovery["runtime_id"], seed_session_id=recovery["session_id"])


class SideConversations:
    def __init__(self, conversations, bindings, coordinator, profiles):
        self.conversations = conversations
        self.bindings = bindings
        self.coordinator = coordinator
        self.profiles = profiles

    async def children(self, parent, tenant_id, user_id):
        cursor = get_db().chat_sessions.find({
            "main_id": tenant_id, "user_id": user_id, "side_parent_id": parent,
        }, {"title": 1}).sort("created_at", -1)
        return [{"id": str(row["_id"]), "title": row["title"]} async for row in cursor]

    async def fork(self, parent, tenant_id, user_id):
        scope = dict(tenant_id=tenant_id, user_id=user_id)
        if not await private(get_db(), tenant_id, user_id, parent):
            raise LookupError("private_conversation_required")
        binding = await self.bindings.current(parent, **scope)
        if not binding or binding.get("user_id") != user_id or (
            binding.get("execution_location") != "server" or binding.get("preset_id") != "askai-enterprise"
            or binding.get("dsh_workspace_id")
        ):
            raise ValueError("unsupported_side_source")
        recover = bool(binding.get("needs_history_reference"))
        if not recover and (binding.get("active_turn") or {}).get("status") in {None, "completed", "failed", "cancelled"}:
            try:
                recover = await self.coordinator.missing_side_journal(binding) is True
                if not recover:
                    binding = await self.coordinator.restore(binding)
            except DshSessionMissingError:
                recover = True
        source = await self.conversations.owned(parent, **scope)
        if source.get("side_parent_id") or not await private(get_db(), tenant_id, user_id, parent):
            raise LookupError("private_conversation_required")
        if not recover:
            profile = await self.profiles.publish_model_profile(
                **scope, actor_id=user_id, model_instance_id=binding["model_instance_id"],
                conversation=True, activate=False,
            )
        child = await self.conversations.create(
            **scope, title=source["title"], side_parent_id=parent,
            side_recovery=({
                "runtime_id": binding["runtime_id"], "session_id": binding["kernel_session_id"],
                "model_instance_id": binding["model_instance_id"],
            } if recover else None),
            side_boundary=int(source.get("next_message_seq") or 0),
        )
        child_id = str(child["_id"])
        if recover:
            return {"id": child_id, "title": child["title"]}
        try:
            await self.coordinator.create_binding(
                **scope, conversation_id=child_id, profile_version=profile.profile_version,
                model_instance_id=profile.model_instance_id, side=True,
                seed_runtime_id=binding["runtime_id"], seed_session_id=binding["kernel_session_id"],
            )
        except Exception:
            await self.conversations.delete_if_empty(child_id, **scope)
            raise
        return {"id": child_id, "title": child["title"]}
