from datetime import datetime, timedelta
from typing import Dict

from .status import REQUEST_STATUS_VALUES, normalize_request_status


async def selected(cursor, loader, tenant, status):
    try:
        while rows := await cursor.to_list(length=256):
            statuses = await loader(rows, main_id=tenant)
            for row in rows:
                row["request_status"] = normalize_request_status(
                    execution_status=statuses.get(str(row.get("_id") or "").strip(), ""),
                    failed_count=row.get("failed_count"), error_text=row.get("error_text"))
                if status not in REQUEST_STATUS_VALUES or row["request_status"] == status:
                    yield row
    finally:
        await cursor.close()


async def summarize(rows, offset, limit):
    now = datetime.utcnow()
    recent_threshold = now - timedelta(days=1)
    total_tokens = 0
    prompt_tokens = 0
    completion_tokens = 0
    internal_calls = 0
    last_called_at = None
    recent_calls = 0
    recent_tokens = 0
    recent_internal_calls = 0
    model_map: Dict[str, Dict[str, int]] = {}
    request_count = 0
    page = []
    async for row in rows:
        if offset <= request_count < offset + limit:
            page.append(row)
        request_count += 1
        row_total = int(row.get("total_tokens") or 0)
        row_prompt = int(row.get("prompt_tokens") or 0)
        row_completion = int(row.get("completion_tokens") or 0)
        row_calls = int(row.get("calls") or 0)
        created_at = row.get("created_at")
        total_tokens += row_total
        prompt_tokens += row_prompt
        completion_tokens += row_completion
        internal_calls += row_calls
        if created_at and (last_called_at is None or created_at > last_called_at):
            last_called_at = created_at
        if isinstance(created_at, datetime) and created_at >= recent_threshold:
            recent_calls += 1
            recent_tokens += row_total
            recent_internal_calls += row_calls
        for model_name in list(row.get("model_names") or []):
            key = str(model_name or "unknown").strip() or "unknown"
            bucket = model_map.setdefault(key, {"calls": 0, "tokens": 0})
            bucket["calls"] += 1
            bucket["tokens"] += row_total
    top_models = sorted(
        [
            {"model_name": model_name, "calls": data["calls"], "tokens": data["tokens"]}
            for model_name, data in model_map.items()
        ],
        key=lambda item: (item["tokens"], item["calls"]),
        reverse=True,
    )[:4]
    return page, {
        "total_calls": request_count,
        "total_tokens": total_tokens,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "avg_tokens": round(float(total_tokens) / request_count, 1) if request_count else 0,
        "internal_calls": internal_calls,
        "last_called_at": last_called_at,
        "last_24h_calls": recent_calls,
        "last_24h_tokens": recent_tokens,
        "last_24h_internal_calls": recent_internal_calls,
        "top_models": top_models,
    }
