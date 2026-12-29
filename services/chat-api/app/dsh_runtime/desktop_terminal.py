"""Reconcile only the desktop turn named by a durable message."""

from app.execution_isolation.task_lifecycle import register_terminal, schedule_terminal
from app.memory.jobs import finish_memory

TERMINALS = {"run.completed": "completed", "run.failed": "failed", "run.cancelled": "cancelled"}


class CancelConflict(ValueError):
    pass


def terminal_status(events: list[dict]) -> str | None:
    return next((TERMINALS[e["type"]] for e in events if e.get("type") in TERMINALS), None)


def event_cursor(event: dict) -> int:
    return int(event.get("stream_seq_end") or event.get("stream_seq") or 0)


async def reconcile_terminal(conversations, bindings, binding, message_id, events, *, tenant_id, user_id):
    active = binding.get("active_turn") or {}
    if active.get("message_id") != message_id:
        return None
    status = terminal_status(events)
    saved = active.get("status")
    if saved in TERMINALS.values():
        if not status:
            await conversations.ensure_assistant_terminal(
                message_id=message_id, tenant_id=tenant_id, status=saved,
            )
        status = saved
    if not status:
        return None
    scope = dict(message_id=message_id, tenant_id=tenant_id, user_id=binding.get("user_id") or user_id,
                 conversation_id=str(binding["conversation_id"]))
    pending = False
    changed = False
    if saved == "running":
        pending = await register_terminal(**scope, status=status)
        changed = await bindings.finish_turn(str(binding["binding_id"]), message_id=message_id, status=status)
        if changed is False:
            current = await bindings.by_message(message_id, tenant_id=tenant_id)
            latest = (current or {}).get("active_turn") or {}
            if latest.get("status") != status:
                raise CancelConflict("desktop_turn_changed")
    await conversations.clear_active_run(**scope)
    if pending:
        schedule_terminal(message_id)
    if changed is not False and status in ("completed", "failed"):
        await finish_memory(binding, status)
    return status


async def desktop_snapshot(conversations, bindings, binding, message, message_id, tenant_id, user_id, after):
    events = message.get("execution_events") or []
    status = terminal_status(events)
    if binding:
        saved = await reconcile_terminal(conversations, bindings, binding, message_id, events,
                                         tenant_id=tenant_id, user_id=user_id)
        if saved and not status:
            updated = await conversations.message(message_id, tenant_id=tenant_id, user_id=user_id)
            message = updated or message
            events = message.get("execution_events") or []
        status = status or saved
    from .steering.projection import initiator, snapshot_rows
    events = snapshot_rows(events, initiator(message, user_id, binding), message.get("steering_drafts"))
    rows = [e for e in events if event_cursor(e) > after]
    cursor = max([after, *map(event_cursor, rows)])
    return dict(message_id=message_id, session_id=str(message.get("session_id") or ""),
                status=status or "live", exit_reason=status or "live", events=rows,
                next_cursor=cursor, next_index=cursor, live=not status)
