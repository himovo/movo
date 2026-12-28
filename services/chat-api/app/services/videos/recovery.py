"""Recover generated media without ever submitting another generation."""
from datetime import datetime, timezone
import ssl

import httpx

from .provider import parse, request


async def refresh_source(client, config, task):
    if not task.get("provider_id"):
        raise ValueError("missing_provider_task")
    method, url, kwargs = request(config, task)
    if method != "GET":
        raise ValueError("invalid_result_query")
    response = await client.get(url, **kwargs)
    response.raise_for_status()
    result = parse(config, response.json(), task["provider_id"])
    if result["status"] != "saving":
        raise ValueError("result_not_available")
    return result["source"]


def error_code(exc):
    if isinstance(exc, ValueError) and str(exc) in {"input_too_large", "source_unreachable", "invalid_upload_policy"}:
        return str(exc)
    if isinstance(exc, httpx.HTTPStatusError):
        return f"http_{exc.response.status_code}"
    cause = exc
    while cause is not None:
        if isinstance(cause, ssl.SSLCertVerificationError):
            return "certificate_verification_failed"
        cause = cause.__cause__
    return type(exc).__name__


async def retry_save(db, query):
    now = datetime.now(timezone.utc)
    result = await db.video_tasks.update_one(
        {**query, "status": "save_failed", "$or": [
            {"provider_id": {"$type": "string", "$ne": ""}},
            {"source": {"$type": "string", "$ne": ""}, "source_expires": {"$gt": now}},
        ]},
        {"$set": {"status": "saving", "due": now, "errors": 0},
         "$unset": {"lease": "", "last_error": "", "source_expires": ""}},
    )
    return bool(result.matched_count)
