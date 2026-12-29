"""Reconcile a cold native turn with the durable prefix written by the Runner."""


from contextvars import ContextVar


# Keep the established two-argument gateway protocol. Each recovery task
# carries its own run identity, including across simultaneous Worker polls.
snapshot_scope = ContextVar("steering_snapshot_scope", default=None)


async def read_turn(gateway, repo, binding, message_id):
    session = str(binding["kernel_session_id"])
    token = snapshot_scope.set((session, message_id, binding["tenant_id"], repo))
    try:
        return await gateway.events_once(session, int(binding.get("event_cursor") or 0))
    finally:
        snapshot_scope.reset(token)


async def unpersisted(snapshot, db, session, run, tenant):
    rows = db.find(
        {"kernel_session_id": session, "tenant_id": tenant, "message_id": run},
        {"event_id": 1, "kernel_event.payload.native_seq": 1, "kernel_event.source.native_event_type": 1},
    )
    seen, transitions = set(), set()
    async for row in rows:
        event = row.get("kernel_event") or {}
        seq = (event.get("payload") or {}).get("native_seq")
        if seq is not None:
            seen.add((seq, event["source"]["native_event_type"]))
        transitions.add(row["event_id"])
    result = []
    for event in snapshot:
        if event.type == "user.steering":
            if event.payload.get("run_id") == run and event.event_id not in transitions:
                result.append(event)
            continue
        marker = event.payload.get("native_seq"), event.source.native_event_type
        # The complete assistant message carries the settled text. Live deltas
        # may already be visible, so never synthesize a second stream.
        if marker not in seen and event.type != "agent.message.delta":
            result.append(event)
    return result


async def classify(events, prior, guard):
    """Replay prior output decisions before classifying an interrupted answer."""
    from app.dsh_runtime.turn_reply_buffer import TurnReplyBuffer

    from .contracts import enabled
    if not enabled():
        return [(event, None) for event in events]
    if any(row.get("item_kind") == "steering" for row in prior) or any(e.type == "user.steering" for e in events):
        await guard.restore(prior)
    buffer = TurnReplyBuffer()
    # Leave an undecided tail behind the cursor until the next poll.
    return [pair for raw in events for pair in buffer.push(raw)]
