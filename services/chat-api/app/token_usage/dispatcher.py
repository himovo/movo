"""Persist first. The bounded queue is only a wake-up optimization."""
import asyncio
import logging
from datetime import datetime, timedelta

from pymongo.errors import AutoReconnect, DuplicateKeyError

from app.core.db import get_db
from app.core.usage_balance import insert
from app.token_usage.models import TokenUsageRecord
from app.token_usage.push import TokenUsagePushService
from app.token_usage.repository import TokenUsageRepository
from app.token_usage.settlement import settle, settle_batch

logger = logging.getLogger(__name__)


class TokenUsageDispatcher:
    def __init__(self, *, queue_size: int = 512) -> None:
        self._size = max(1, queue_size)
        self._worker = None
        self._push_service = TokenUsagePushService()

    async def start(self):
        if self._worker is None:
            self._queue = asyncio.Queue(self._size)
            self._worker = asyncio.create_task(self._run())

    async def stop(self):
        if self._worker is None:
            return
        try:
            await asyncio.wait_for(self._queue.join(), timeout=8)
        except asyncio.TimeoutError:
            logger.warning("Pending usage will resume on restart")
        self._worker.cancel()
        await asyncio.gather(self._worker, return_exceptions=True)
        self._worker = None

    async def submit(self, record):
        db = get_db()
        repo = TokenUsageRepository(db)
        for attempt in range(3):
            try:
                await insert(db, record, lambda: repo.insert(record))
                break
            except DuplicateKeyError:
                previous = await db.token_usage_logs.find_one({"request_id": record.request_id})
                if not previous or any(previous.get(k) != getattr(record, k)
                                       for k in ("main_id", "user_id", "total_tokens")):
                    raise
                return True
            except AutoReconnect:
                if attempt == 2:
                    raise
                await asyncio.sleep(0.1 * (attempt + 1))
        if self._worker and not self._queue.full():
            self._queue.put_nowait(record)
        return True

    async def _process(self, record):
        db = get_db()
        if await settle(db, record):
            await self._push(db, record)

    async def _push(self, db, record):
        result = await self._push_service.push(record)
        if result.enabled:
            await TokenUsageRepository(db).mark_push_result(
                record.request_id, status="success" if result.pushed else "failed", error=result.error)

    async def recover(self):
        db = get_db()
        logs = db.token_usage_logs
        query = {"settlement_due": {"$lte": datetime.utcnow()}}
        groups = {}
        count = 0
        async for row in logs.find(query).sort("settlement_due", 1).limit(64):
            count += 1
            try:
                record = TokenUsageRecord.model_validate(row)
                groups.setdefault(record.main_id, []).append(record)
            except ValueError:
                logger.error("Invalid usage record")
                await logs.update_one({"_id": row["_id"], **query}, {
                    "$set": {"settlement_due": datetime.utcnow() + timedelta(seconds=30)}})
        for records in groups.values():
            try:
                if len(records) == 1:
                    await self._process(records[0])
                else:
                    for record in await settle_batch(db, records):
                        await self._push(db, record)
            except Exception:
                logger.exception("Usage recovery failed")
                await logs.update_many({"request_id": {"$in": [r.request_id for r in records]}, **query}, {
                    "$set": {"settlement_due": datetime.utcnow() + timedelta(seconds=30)}})
        return count == 64

    async def _run(self):
        loop = asyncio.get_running_loop()
        next_scan = 0
        while True:
            try:
                if loop.time() >= next_scan:
                    next_scan = loop.time() + 2
                    if await self.recover() is True:
                        next_scan = 0
                        if self._queue.empty():
                            continue
                try:
                    record = await asyncio.wait_for(self._queue.get(), timeout=2)
                except asyncio.TimeoutError:
                    continue
                try:
                    await self._process(record)
                finally:
                    self._queue.task_done()
            except Exception:
                logger.exception("Usage processing failed, durable records will be retried")
                await asyncio.sleep(0.2)
