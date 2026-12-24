"""Share bounded report queries across the dashboard and capability views."""
import asyncio
from datetime import datetime, timedelta
import logging

from fastapi import HTTPException
from pymongo.errors import PyMongoError

from app.services.analytics_cache import cached_compute
from app.services.execution_metrics import RUN_END, execution_pipeline, add_execution
from app.services.history_metrics import missing_history
from app.services.usage_rollup import MAX_QUERY_TIME_MS, token_pipeline, add_model_row


logger = logging.getLogger(__name__)
_scan_slot = asyncio.Lock()


async def read_snapshot(db, main_id: str, end: datetime, count: int):
    start = end - timedelta(days=count)
    days = [{
        "date": (start + timedelta(days=i + 1)).date().isoformat(),
        "sessions": set(), "users": set(), "user_runs": {}, "skills": {}, "tools": {}, "plugins": {},
        **dict.fromkeys(RUN_END, 0),
    } for i in range(count)]
    options = dict(allowDiskUse=False, maxTimeMS=MAX_QUERY_TIME_MS, batchSize=500)
    async for row in db.token_usage_logs.aggregate(token_pipeline(main_id, start, end), **options):
        add_model_row(days[int(row["_id"]["day"])], row)
    outcomes = {}
    selections = []
    seen_runs: set[tuple[str, str]] = set()
    seen = set()
    pending = {}
    hours = [{"users": set(), "sessions": set(), "capability_calls": 0, **dict.fromkeys(RUN_END, 0)} for _ in range(24)]
    days[-1]["hours"] = hours

    def consume(row):
        key, event = row["_id"], row["last"]
        message = (str(key.get("session") or ""), str(key["message"]))
        identity = (key["message"], key["kind"], key.get("item", ""))
        if key["kind"] == "run" and event["type"] == "run.started":
            pending[message] = row
            return
        seen.add(identity)
        if key["kind"] == "run":
            seen_runs.add(message)
            outcomes[message] = event["type"]
            prior = pending.pop(message, None)
            if prior:
                row["run_start"] = prior["last"]["at"]
        elif key["kind"] == "skill":
            selections.append((message, row))
            return
        add_execution(days, start, row)

    async for row in db.kernel_event_projections.aggregate(execution_pipeline(main_id, start, end), **options):
        if row["last"]["type"] != "item.started":
            consume(row)
    async for row in missing_history(db, main_id, start, end, seen):
        consume(row)
    for message, row in selections:
        add_execution(days, start, row, outcomes.get(message))

    binding_cursor = db.agent_kernel_bindings.find(
        {
            "tenant_id": main_id,
            "updated_at": {"$gte": start},
            "active_turn.message_id": {"$exists": True, "$nin": ["", None]},
        },
        {
            "conversation_id": 1,
            "user_id": 1,
            "updated_at": 1,
            "active_turn.message_id": 1,
            "active_turn.status": 1,
            "active_turn.started_at": 1,
            "active_turn.finished_at": 1,
        },
    ).batch_size(500).max_time_ms(MAX_QUERY_TIME_MS)
    async for b_doc in binding_cursor:
        turn = b_doc.get("active_turn") or {}
        conv_id = str(b_doc.get("conversation_id") or "")
        msg_id = str(turn.get("message_id") or "")
        if not msg_id or (conv_id, msg_id) in seen_runs:
            continue
        status = "run." + str(turn.get("status") or "")
        started = turn.get("started_at")
        finished = turn.get("finished_at") or b_doc.get("updated_at")
        if not isinstance(started, datetime) or not start <= started < end:
            started = None
        if status not in RUN_END or not isinstance(finished, datetime) or not start <= finished < end:
            if not started or (conv_id, msg_id) in pending:
                continue
            status, finished = "run.started", started
        consume({"_id": {"session": conv_id, "message": msg_id, "kind": "run"},
                 "run_start": started, "last": {"at": finished, "user": b_doc.get("user_id"), "type": status}})
    for row in pending.values():
        add_execution(days, start, row)
    return end, days


async def load_snapshot(db, main_id: str, days: int):
    count = 365 if days >= 365 else max(30, 2 * days)
    ttl = 120 if count >= 365 else 60

    async def load():
        try:
            await asyncio.wait_for(_scan_slot.acquire(), timeout=1)
        except asyncio.TimeoutError as exc:
            raise HTTPException(503, "Report capacity exhausted", headers={"Retry-After": "2"}) from exc
        try:
            now = datetime.utcnow()
            end = now.replace(microsecond=now.microsecond // 1000 * 1000)
            return await asyncio.wait_for(read_snapshot(db, main_id, end, count), timeout=8)
        except (PyMongoError, asyncio.TimeoutError) as exc:
            logger.warning("Workbench snapshot unavailable: %s code=%s",
                           type(exc).__name__, getattr(exc, "code", None))
            # Cache the failure marker too. Concurrent refreshes must not repeat a timed-out scan.
            return None
        finally:
            _scan_slot.release()

    result = await cached_compute(f"analytics:{count}:{main_id}", ttl, load)
    if result is None:
        raise HTTPException(503, "Report unavailable", headers={"Retry-After": "60"})
    return result
