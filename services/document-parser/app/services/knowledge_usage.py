"""Record provider-reported knowledge usage without retaining source material."""

from __future__ import annotations

import logging
import time
from datetime import datetime
from typing import Any
from uuid import uuid4

from app.core.db import get_db

logger = logging.getLogger(__name__)
_INPUT_ONLY = {"knowledge_embedding", "knowledge_rerank"}


def _count(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        return None
    try:
        number = int(value)
    except ValueError:
        return None
    return number if 0 <= number < 2**63 else None


def token_counts(response: dict, stage: str) -> tuple[int, int, int] | None:
    usage = response.get("usage")
    if not isinstance(usage, dict):
        return None
    prompt = _count(usage.get("prompt_tokens", usage.get("input_tokens")))
    completion = _count(usage.get("completion_tokens", usage.get("output_tokens")))
    total = _count(usage.get("total_tokens"))
    if prompt is None and completion is None:
        if total is None:
            return None
        if stage in _INPUT_ONLY:
            prompt = total
    if total is None:
        total = (prompt or 0) + (completion or 0)
    if prompt is None and completion is not None:
        prompt = max(0, total - completion)
    if completion is None and prompt is not None and stage not in _INPUT_ONLY:
        completion = max(0, total - prompt)
    return prompt or 0, completion or 0, total


def record_usage(main_id: str, stage: str, model_id: str, model: str, started: float, response: dict) -> None:
    """One record per returned model response, even if downstream parsing fails."""
    try:
        counts = token_counts(response, stage)
        if not main_id or counts is None:
            logger.warning("No attributable provider token counts for stage=%s", stage)
            return
        prompt, completion, total = counts
        now = datetime.utcnow()
        # Reporting only. No settlement queue, point debit or external usage push.
        row = {
            "request_id": "kb_" + uuid4().hex, "main_id": main_id, "stage": stage,
            "intent": "knowledge", "session_id": "", "user_request_id": "", "user_id": "",
            "model_id": model_id, "model_name": model, "status": "completed",
            "request_title_en": stage, "request_title_zh": "", "prompt": "",
            "prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": total,
            "start_time": int(started * 1000), "end_time": int(time.time() * 1000),
            "created_at": now, "updated_at": now, "report_only": True,
        }
        get_db().token_usage_logs.insert_one(row)
    except Exception as exc:
        # A reporting outage must not replay a paid provider request.
        logger.warning("Knowledge usage write failed stage=%s error=%s", stage, type(exc).__name__)
