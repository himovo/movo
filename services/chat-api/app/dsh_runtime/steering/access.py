"""No implicit admission for an owner, legacy session, scheduled job or another device."""

from app.dsh_runtime.bindings import KernelBindingRepository
from app.dsh_runtime.conversation.participants_repository import SessionParticipantsRepository
from .contracts import capability
from app.dsh_runtime.turn_cancellation import assert_run_initiator, member_conversation


class Conflict(ValueError):
    pass


async def target(db, tenant, user, session, message, *, desktop=None, new_input=False, receipt=False):
    conversation = await member_conversation(
        db, SessionParticipantsRepository(db), session, tenant_id=tenant, user_id=user,
    )
    if new_input and not capability("SHARED") and (
        str(conversation.get("user_id")) != user or
        await SessionParticipantsRepository(db).list(session, tenant_id=tenant)
    ):
        raise PermissionError("steering_shared_disabled")
    binding = await KernelBindingRepository(db).current(session, tenant_id=tenant, user_id=user)
    turn = (binding or {}).get("active_turn") or {}
    if (receipt and turn.get("message_id") == message and turn.get("status") in {"completed", "failed", "cancelled"}
            and binding.get("execution_location") == "server"
            and (turn.get("turn_metadata") or {}).get("initiator_user_id") == user):
        return binding
    active = conversation.get("active_run") or {}
    if active.get("message_id") != message or active.get("status") != "running":
        raise Conflict("turn_not_running")
    assert_run_initiator(conversation, conversation_id=session, user_id=user)
    if turn.get("message_id") != message or turn.get("status") != "running":
        raise Conflict("turn_changed")
    recorded_user = (turn.get("turn_metadata") or {}).get("initiator_user_id")
    if recorded_user and recorded_user != user:
        raise PermissionError("initiator_changed")
    context = turn.get("turn_context") or {}
    if (context.get("selected_command_id") or context.get("is_command") or context.get("scheduled_run_id")
            or active.get("scheduled_run_id") or active.get("intervention") or turn.get("intervention")
            or (turn.get("turn_metadata") or {}).get("scheduled_run_id")):
        raise Conflict("turn_not_steerable")
    if desktop:
        if (binding.get("execution_location") != "desktop" or binding.get("user_id") != user
                or binding.get("kernel_session_id") != desktop[0] or binding.get("device_id") != desktop[1]):
            raise PermissionError("desktop_binding_changed")
    elif binding.get("execution_location") == "desktop":
        raise Conflict("desktop_steer_requires_bound_device")
    return binding
