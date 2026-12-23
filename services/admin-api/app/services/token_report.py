"""Bounded cursor consumption shared by live reports and offline rollups."""
import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from app.repositories.directory_repository import USER_ORG_REL_COLLECTION
from app.services.model_pricing import calculate_cost, load_model_prices, serialize_costs
from app.services.token_usage_analytics_helpers import load_execution_statuses
from app.services.token_usage_status import REQUEST_STATUS_VALUES, normalize_request_status


def _normalize_utc_datetime(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _format_utc_datetime(value: Any) -> str | None:
    normalized = _normalize_utc_datetime(value)
    if normalized is None:
        return None
    return normalized.isoformat().replace("+00:00", "Z")


def pipeline(match, *, live=False):
    group_id_expr = {
        "$cond": {
            "if": {"$or": [{"$eq": ["$user_request_id", ""]}, {"$not": ["$user_request_id"]}]},
            "then": "$request_id",
            "else": "$user_request_id"
        }
    }
    data_pipeline = [
        {"$match": match},
        {"$sort": {"created_at": 1, "_id": 1}},
        {"$group": {
            "_id": group_id_expr,
            "session_id": {"$first": "$session_id"},
            "user_request_id": {"$first": "$user_request_id"},
            "trace_id": {"$first": "$trace_id"},
            "request_id": {"$first": "$request_id"},
            "main_id": {"$first": "$main_id"},
            "user_id": {"$first": "$user_id"},
            "stage": {"$first": "$stage"},
            "intent": {"$first": "$intent"},
            "node_id": {"$first": "$node_id"},
            "failed_count": {"$sum": {"$cond": [{"$eq": ["$status", "failed"]}, 1, 0]}},
            "error_text": {"$first": {"$ifNull": ["$response_payload.error", "$push_error"]}},
            "model_name": {"$first": "$model_name"},
            "usage_parts": {"$push": {"tokens": "$total_tokens", "model_id": "$model_id", "model_name": "$model_name", "prompt_tokens": "$prompt_tokens", "completion_tokens": "$completion_tokens"}},
            "request_title_zh": {"$first": "$request_title_zh"},
            "request_title_en": {"$first": "$request_title_en"},
            "prompt": {"$first": "$prompt"},
            "start_time": {"$min": "$start_time"},
            "end_time": {"$max": "$end_time"},
            "total_tokens": {"$sum": {"$ifNull": ["$total_tokens", 0]}},
            "prompt_tokens": {"$sum": {"$ifNull": ["$prompt_tokens", 0]}},
            "completion_tokens": {"$sum": {"$ifNull": ["$completion_tokens", 0]}},
            "created_at": {"$min": "$created_at"},
            "updated_at": {"$max": "$updated_at"},
            "calls": {"$sum": 1}
        }},
        {"$sort": {"created_at": -1, "_id": -1}},
    ]
    if live:
        # Live titles come from scoped messages. Preserve the offline pipeline contract.
        group = next(stage["$group"] for stage in data_pipeline if "$group" in stage)
        for field in ("prompt", "request_title_en", "request_title_zh"):
            group.pop(field)
    return data_pipeline


async def normalize(rows, tenant):
    statuses = await load_execution_statuses(rows, tenant)
    for row in rows:
        row["status"] = normalize_request_status(
            execution_status=statuses.get(str(row.get("_id") or "").strip(), ""),
            failed_count=row.get("failed_count"), error_text=row.get("error_text"))


async def records(db, match, grouped, status, tenant):
    coll = db.token_usage_logs
    order = ([("start_time", 1), ("end_time", 1), ("_id", 1)] if match.get("user_request_id")
             else [("end_time", -1), ("created_at", -1), ("_id", -1)])
    excluded = {"request_payload": 0, "response_payload": 0, "prompt": 0}
    cursor = (coll.aggregate(pipeline(match, live=True), allowDiskUse=True, batchSize=256) if grouped else
              coll.find(match, excluded).sort(order).batch_size(256))
    try:
        while batch := await cursor.to_list(length=256):
            if grouped and status in REQUEST_STATUS_VALUES:
                await normalize(batch, tenant)
                batch = [row for row in batch if row["status"] == status]
            for row in batch:
                yield row
            await asyncio.sleep(0)
    finally:
        await cursor.close()


async def report(db, match, grouped, requested_status, resolved_main_id, offset, limit, *, source=None, as_of=None):
    prices = await load_model_prices(db, resolved_main_id)
    total_calls = 0
    total_tokens = 0
    prompt_tokens = 0
    completion_tokens = 0
    costs = {"CNY": Decimal(0), "USD": Decimal(0)}
    recent_costs = {"CNY": Decimal(0), "USD": Decimal(0)}
    priced_calls = {"CNY": 0, "USD": 0}
    unpriced_calls = 0
    last_called_at = None
    all_active_users = set()
    all_active_user_requests = set()
    recent_calls = 0
    recent_tokens = 0
    now = _normalize_utc_datetime(as_of) or datetime.now(timezone.utc)
    recent_threshold = now - timedelta(days=1)

    page = []
    total = 0
    async for row in (source if source is not None else records(db, match, grouped, requested_status, resolved_main_id)):
        if offset <= total < offset + limit:
            page.append(row)
        total += int(row["requests"]) if source is not None and "requests" in row else 1
        row_prompt = int(row.get("prompt_tokens") or 0)
        row_comp = int(row.get("completion_tokens") or 0)
        row_total = int(row.get("total_tokens") or 0)
        row_calls = int(row.get("calls") or 1)

        total_calls += row_calls
        total_tokens += row_total
        prompt_tokens += row_prompt
        completion_tokens += row_comp
        for part in row.get("usage_parts") or [row]:
            multiplicity = int(part.get("count", 1)) if source is not None else 1
            price_result = calculate_cost(part, prices)
            if price_result is None:
                unpriced_calls += multiplicity
                continue
            currency, amount = price_result
            costs[currency] += amount
            priced_calls[currency] += multiplicity
            if _normalize_utc_datetime(row.get("created_at")) and _normalize_utc_datetime(row.get("created_at")) >= recent_threshold:
                recent_costs[currency] += amount

        row_last = _normalize_utc_datetime(row.get("created_at"))
        if row_last:
            if last_called_at is None or row_last > last_called_at:
                last_called_at = row_last

        if source is not None:
            all_active_users.update(row.get("users", ()))
        row_user_id = str(row.get("user_id") or "").strip()
        if row_user_id:
            all_active_users.add(row_user_id)
        row_request_id = str(row.get("user_request_id") or row.get("_id") or row.get("request_id") or "").strip()
        if not grouped and row_request_id:
            all_active_user_requests.add(row_request_id)
        if isinstance(row_last, datetime) and row_last >= recent_threshold:
            recent_calls += row_calls
            recent_tokens += row_total

    active_user_ids = list(all_active_users)
    active_dept_count = 0
    if active_user_ids:
        dept_match: dict[str, Any] = {"user_id": {"$in": active_user_ids}}
        if resolved_main_id:
            dept_match["main_id"] = resolved_main_id
        distinct_depts = await db[USER_ORG_REL_COLLECTION].distinct("org_id", dept_match)
        active_dept_count = len([dept_id for dept_id in distinct_depts if str(dept_id or "").strip()])

    request_count = total if grouped else len(all_active_user_requests)
    avg_tokens = 0.0
    if request_count > 0:
        avg_tokens = float(total_tokens) / request_count

    summary = {
        "totalCalls": total_calls,
        "totalTokens": total_tokens,
        "promptTokens": prompt_tokens,
        "completionTokens": completion_tokens,
        "avgTokens": round(avg_tokens, 1),
        "lastCalledAt": _format_utc_datetime(last_called_at),
        "last24hCalls": recent_calls,
        "last24hTokens": recent_tokens,
        "activeUsers": len(active_user_ids),
        "activeDepartments": int(active_dept_count),
        "costsByCurrency": serialize_costs(costs),
        "pricedCallsByCurrency": priced_calls,
        "avgCostsByCurrency": serialize_costs({key: value / request_count if request_count else Decimal(0) for key, value in costs.items()}),
        "last24hCostsByCurrency": serialize_costs(recent_costs),
        "unpricedCalls": unpriced_calls,
    }

    if grouped and page and requested_status not in REQUEST_STATUS_VALUES:
        await normalize(page, resolved_main_id)
    return page, total, summary
