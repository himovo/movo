"""Read only execution metadata. Prefer durable terminal events over message copies."""
from datetime import datetime, timedelta

from app.services.execution_metrics import RUN_END, TOOL_END
from app.services.usage_rollup import MAX_QUERY_TIME_MS

FIELDS = ("type", "ts", "item_kind", "item_id", "event_id", "payload.name", "payload.callId",
          "payload.plugin_name", "payload.category", "payload.skill_name", "payload.source_id",
          "payload.source_scope")


def history_rows(message, start, end):
    mid = message.get("message_id")
    if not mid:
        return
    session = str(message.get("session_id") or "")
    started = None
    rows = {}
    begins = {}
    for event in message.get("execution_events") or ():
        ts = event.get("ts")
        if not isinstance(ts, (float, int)) or not 0 < ts < 253402300799000:
            continue
        at = datetime.utcfromtimestamp(ts / 1000)
        if not start <= at < end:
            continue
        status = event.get("type")
        payload = event.get("payload") or {}
        item = payload.get("callId") or event.get("item_id") or event.get("event_id")
        if status in RUN_END or status == "run.started":
            kind, item = "run", ""
            if status == "run.started":
                started = started or at
                if (kind, item) in rows:
                    continue
        elif event.get("item_kind") == "tool" and item:
            kind = "tool"
            if status == "item.started":
                begins[item] = (ts, payload.get("name"), payload.get("plugin_name"))
                continue
            if status not in TOOL_END:
                continue
        elif status == "item.completed" and payload.get("category") == "skill" and payload.get("skill_name"):
            kind = "skill"
            item = item or payload.get("source_id") or payload["skill_name"]
        else:
            continue
        begin, name, plugin = begins.get(item, (None, None, None)) if kind == "tool" else (None, None, None)
        rows[kind, item] = {
            "_id": {"session": session, "message": mid, "kind": kind, "item": item},
            "started": begin, "run_start": started if kind == "run" else None,
            "last": {"at": at, "ts": ts, "type": status, "user": message.get("user_id"),
                     "name": payload.get("name") or name, "plugin": payload.get("plugin_name") or plugin,
                     "skill": payload.get("skill_name"), "source": payload.get("source_id"),
                     "scope": payload.get("source_scope")},
        }
    yield from rows.values()


async def missing_history(db, tenant, start, end, seen):
    projection = {"session_id": 1, "message_id": 1, "user_id": 1, "_id": 0}
    projection.update({"execution_events." + k: 1 for k in FIELDS})
    cursor = db.chat_messages.find({
        "main_id": tenant, "runtime_owner": "dsh", "role": "assistant",
        "created_at": {"$gte": start - timedelta(days=1), "$lt": end},
    }, projection).batch_size(64).max_time_ms(MAX_QUERY_TIME_MS)
    async for message in cursor:
        for row in history_rows(message, start, end):
            key = row["_id"]
            identity = (key["message"], key["kind"], key["item"])
            if identity not in seen:
                seen.add(identity)
                yield row
