"""One outcome per message or tool call, using the persisted UI event journal."""
from datetime import datetime
from typing import Any

RUN_END = ("run.completed", "run.failed", "run.cancelled")
TOOL_END = ("item.completed", "item.failed")


def execution_pipeline(main_id: str, start: datetime, end: datetime) -> list[dict]:
    run = {"$in": ["$type", ["run.started", *RUN_END]]}
    tool = {"$eq": ["$item_kind", "tool"]}
    return [
        {"$match": {
            "tenant_id": main_id, "created_at": {"$gte": start, "$lt": end},
            "message_id": {"$exists": True, "$nin": ["", None]},
            "$or": [
                {"type": {"$in": ["run.started", *RUN_END]}},
                {"item_kind": "tool", "type": {"$in": ["item.started", *TOOL_END]}},
                {"type": "item.completed", "payload.category": "skill", "payload.skill_name": {"$exists": True}},
            ],
        }},
        {"$group": {
            "_id": {
                "session": "$conversation_id", "message": "$message_id",
                "kind": {"$cond": [run, "run", {"$cond": [tool, "tool", "skill"]}]},
                "item": {"$cond": [run, "", {"$ifNull": ["$payload.callId", {"$ifNull": ["$item_id", "$event_id"]}]}]},
            },
            "tool_start": {"$max": {"$cond": [
                {"$eq": ["$type", "item.started"]},
                {"seq": "$stream_seq", "name": "$payload.name", "plugin": "$payload.plugin_name"}, None,
            ]}},
            "started": {"$min": {"$cond": [{"$eq": ["$type", "item.started"]}, "$ts", None]}},
            "run_start": {"$min": {"$cond": [{"$eq": ["$type", "run.started"]}, "$created_at", None]}},
            # BSON documents compare fields in order. A terminal event wins over a start,
            # then the durable stream ordinal resolves duplicate terminal events.
            "last": {"$max": {
                "terminal": {"$in": ["$type", [*RUN_END, *TOOL_END]]},
                "seq": {"$ifNull": ["$stream_seq", 0]}, "at": "$created_at",
                "type": "$type", "user": "$user_id", "ts": "$ts", "name": "$payload.name",
                "plugin": "$payload.plugin_name", "skill": "$payload.skill_name",
                "source": "$payload.source_id", "scope": "$payload.source_scope",
            }},
        }},
    ]


def record_user_run(day: dict, user: str | None, session: str | None, terminal_type: str | None = None) -> None:
    if not user:
        return
    entry = day.setdefault("user_runs", {}).setdefault(
        user,
        {"sessions": set(), "tasks": 0, "completed": 0, "failed": 0},
    )
    if session:
        entry["sessions"].add(session)
    if terminal_type in RUN_END:
        entry["tasks"] += 1
        if terminal_type == "run.completed":
            entry["completed"] += 1
        elif terminal_type == "run.failed":
            entry["failed"] += 1


def add_execution(days: list[dict], start: datetime, row: dict[str, Any], outcome: str | None = None) -> None:
    key, event = row["_id"], row["last"]
    day = days[(event["at"] - start).days]
    hours = day.get("hours")
    if hours:
        hour = hours[(event["at"] - start).seconds // 3600]
        if event["type"] in RUN_END:
            hour[event["type"]] += 1
        elif event["type"] in TOOL_END:
            hour["capability_calls"] += 1
    user = event.get("user")
    if key["kind"] == "run":
        sess = key.get("session")
        for at in (row.get("run_start"), event["at"]):
            if at:
                active = days[(at - start).days]
                if user:
                    active["users"].add(user)
                if sess:
                    active["sessions"].add(sess)
                if active.get("hours"):
                    slot = active["hours"][(at - start).seconds // 3600]
                    if user:
                        slot["users"].add(user)
                    if sess:
                        slot["sessions"].add(sess)
                record_user_run(active, user, sess)
        if event["type"] in RUN_END:
            day[event["type"]] += 1
            record_user_run(day, user, sess, event["type"])
        return
    if key["kind"] == "skill":
        name = event.get("skill")
        if name:
            identity = (event.get("scope"), event.get("source") or name)
            item = day["skills"].setdefault(identity, {
                "name": name, "calls": 0, "users": set(), "resolved": 0, "failed": 0,
            })
            item["calls"] += 1
            item["resolved"] += int(outcome in ("run.completed", "run.failed"))
            item["failed"] += int(outcome == "run.failed")
            if user:
                item["users"].add(user)
        return
    if event["type"] not in TOOL_END:
        return
    initial = row.get("tool_start") or {}
    plugin = event.get("plugin") or initial.get("plugin")
    # Plugin-backed tools belong to the plugin category only in additive totals.
    category = "plugins" if plugin else "tools"
    name = plugin or event.get("name") or initial.get("name") or "unknown"
    item = day[category].setdefault(name, {
        "calls": 0, "failedCalls": 0, "users": set(), "durationSum": 0, "timedCalls": 0,
    })
    item["calls"] += 1
    item["failedCalls"] += int(event["type"] == "item.failed")
    if user:
        item["users"].add(user)
    begin, finish = row.get("started"), event.get("ts")
    if begin and finish and finish >= begin:
        item["timedCalls"] += 1
        item["durationSum"] += finish - begin


def merge_activity(days: list[dict], category: str) -> dict:
    result = {}
    for day in days:
        for key, item in day[category].items():
            entry = result.setdefault(key, {"users": set()})
            for field, value in item.items():
                if field == "users":
                    entry[field].update(value)
                elif field == "name":
                    entry[field] = value
                else:
                    entry[field] = entry.get(field, 0) + value
    return result


def run_summary(days: list[dict]) -> dict:
    completed, failed, cancelled = (sum(day[k] for day in days) for k in RUN_END)
    finished = completed + failed
    return {
        "tasks": finished + cancelled, "failedTasks": failed, "cancelledTasks": cancelled,
        "taskSuccessRate": round(100 * completed / finished, 2) if finished else None,
    }


def merge_user_runs(days: list[dict]) -> dict[str, dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    for day in days:
        for uid, info in (day.get("user_runs") or {}).items():
            target = merged.setdefault(
                uid,
                {"sessions": set(), "tasks": 0, "completed": 0, "failed": 0},
            )
            target["sessions"].update(info["sessions"])
            target["tasks"] += info["tasks"]
            target["completed"] += info["completed"]
            target["failed"] += info["failed"]
    return merged
