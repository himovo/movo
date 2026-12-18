"""Bound expensive report traffic separately from the operational API."""
import asyncio
import logging
import os
from contextvars import ContextVar
from time import monotonic

from fastapi import HTTPException, Request
from pymongo.errors import ExecutionTimeout, NetworkTimeout, WaitQueueTimeoutError

reporting = ContextVar("reporting", default=False)
logger = logging.getLogger(__name__)


async def report_slot(request: Request):
    state = request.app.state
    if not hasattr(state, "report_slots"):
        state.report_slots = asyncio.Semaphore(max(1, int(os.getenv("MOVO_REPORT_CONCURRENCY", "6"))))
    started = monotonic()
    try:
        await asyncio.wait_for(state.report_slots.acquire(), timeout=1)
    except asyncio.TimeoutError as error:
        logger.warning("Report capacity exhausted: %s", request.url.path)
        raise HTTPException(503, "Report capacity exhausted", headers={"Retry-After": "2"}) from error
    token = reporting.set(True)
    try:
        yield
    except (ExecutionTimeout, NetworkTimeout, WaitQueueTimeoutError) as error:
        logger.warning("Report timeout: %s %s", request.url.path, type(error).__name__)
        raise HTTPException(504, "Report timed out") from error
    finally:
        reporting.reset(token)
        state.report_slots.release()
        elapsed = monotonic() - started
        if elapsed >= 2:
            logger.warning("Slow report: %s %.3fs", request.url.path, elapsed)
