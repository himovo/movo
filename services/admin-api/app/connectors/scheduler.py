from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from app.core.db import get_db
from .repository import CONNECTOR_COLLECTION
from .sync_engine import run_directory_sync

logger = logging.getLogger(__name__)
_scheduler_task: asyncio.Task[None] | None = None


def _as_utc(value: object) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


async def _poll_due_connectors() -> None:
    now = datetime.now(timezone.utc)
    cursor = get_db()[CONNECTOR_COLLECTION].find(
        {
            "enabled": True,
            "directory.enabled": True,
            "directory.sync_interval_minutes": {"$gt": 0},
        }
    )
    rows = await cursor.to_list(length=500)
    for row in rows:
        connector_id = str(row.get("_id") or "")
        main_id = str(row.get("main_id") or "")
        dir_cfg = dict(row.get("directory") or {})
        interval = int(dir_cfg.get("sync_interval_minutes") or 0)
        if interval <= 0 or not connector_id or not main_id:
            continue
        last_sync = _as_utc(dir_cfg.get("last_sync_at"))
        if last_sync is not None and (now - last_sync) < timedelta(minutes=interval):
            continue
        try:
            await run_directory_sync(main_id, connector_id, trigger="scheduled", operator="scheduler")
        except Exception as exc:
            logger.warning(
                "Scheduled directory sync failed: connector_id=%s main_id=%s error=%s",
                connector_id,
                main_id,
                exc,
            )


async def _scheduler_loop() -> None:
    while True:
        try:
            await _poll_due_connectors()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Connector sync scheduler iteration failed: %s", exc)
        await asyncio.sleep(60)


def start_connector_sync_scheduler() -> None:
    global _scheduler_task
    if _scheduler_task is None or _scheduler_task.done():
        _scheduler_task = asyncio.create_task(_scheduler_loop())


async def stop_connector_sync_scheduler() -> None:
    global _scheduler_task
    if _scheduler_task is not None:
        _scheduler_task.cancel()
        try:
            await _scheduler_task
        except asyncio.CancelledError:
            pass
        _scheduler_task = None
