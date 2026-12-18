"""Durable conversation watermarks, leases and bounded retries. Jobs contain IDs only."""
import asyncio
import logging
import time
from datetime import datetime, timezone, timedelta
from uuid import uuid4
from pymongo import ReturnDocument
from .digest import identity
from .evidence import scope
from .learning import private
from .lease import Busy
from .personal import Personal
from .stages import personal_job
from app.core.db import get_db
from app.product.extensions import get_product_extension

log = logging.getLogger(__name__)
_worker = None


async def enqueue(db, binding, status):
    tenant, user, session = (binding[k] for k in ("tenant_id", "user_id", "conversation_id"))
    active = binding.get("active_turn") or {}
    ctx = active.get("turn_context") or {}
    if ((active.get("turn_metadata") or {}).get("initiator_user_id") != user
            or ctx.get("knowledge_qa_enabled") or ctx.get("product_execution")
            or ctx.get("browser_resume") or ctx.get("selected_command_id") or ctx.get("is_command")
            or str(ctx.get("user_request", "")).strip().startswith("/")
            or not await private(db, tenant, user, session)):
        return
    admitted = active["started_at"].replace(tzinfo=timezone.utc).timestamp()
    enabled = await Personal(db, tenant, user).active()
    branches = {}
    if enabled and enabled.get("changed_at", 0) <= admitted:
        branches["personal"] = enabled.get("changed_at", 0)
    provider = get_product_extension().memory_provider
    if provider:
        try:
            stamp = await asyncio.wait_for(provider.epoch(db, tenant, user, admitted), 0.6)
            if stamp:
                branches["extension"] = stamp
        except Exception as exc:
            log.warning("Extension admission failed: %s", type(exc).__name__)
    if not branches:
        return
    row = await db.chat_messages.find_one_and_update(
        {**scope(binding), "message_id": active["message_id"], "role": "assistant"},
        {"$set": {"memory_admission": {"branches": branches, "model": binding["model_instance_id"], "status": status}}},
        projection={"seq": 1})
    if not row:
        return
    safe = {k: binding[k] for k in ("tenant_id", "user_id", "conversation_id", "model_instance_id")}
    for branch, epoch in branches.items():
        key = identity(safe, branch, epoch)
        await db.memory_jobs.update_one({"_id": key}, {
            "$max": {"through": row["seq"]},
            "$setOnInsert": {"binding": safe, "branch": branch, "epoch": epoch, "watermark": 0, "lease": 0},
            "$set": {"due": time.time() + 25, "attempts": 0, "pending": True,
                     "expires": datetime.now(timezone.utc) + timedelta(days=30)},
        }, upsert=True)


async def finish_memory(binding, status):
    try:
        await asyncio.wait_for(enqueue(get_db(), binding, status), 1.5)
    except Exception as exc:
        log.warning("Unable to queue memory: %s", type(exc).__name__)


async def run_one(db):
    now, token = time.time(), uuid4().hex
    job = await db.memory_jobs.find_one_and_update(
        {"pending": True, "due": {"$lte": now}, "lease": {"$lte": now}, "attempts": {"$lt": 4}},
        {"$set": {"lease": now + 210, "token": token}, "$inc": {"attempts": 1}},
        sort=[("due", 1)], return_document=ReturnDocument.AFTER)
    if not job:
        return False
    claim = {"_id": job["_id"], "token": token}
    b = job["binding"]
    try:
        if job["watermark"] < job["through"] and await private(
                db, b["tenant_id"], b["user_id"], b["conversation_id"]):
            if job["branch"] == "personal":
                await asyncio.wait_for(personal_job(db, job), 180)
            else:
                provider = get_product_extension().memory_provider
                if provider:
                    await asyncio.wait_for(provider.consolidate(db, job), 180)
        await db.memory_jobs.update_one(claim, [{"$set": {
            "watermark": job["through"], "lease": 0, "attempts": 0,
            "pending": {"$gt": ["$through", job["through"]]},
        }}])
    except Busy:
        await db.memory_jobs.update_one(claim, {"$set": {"lease": 0, "due": time.time() + 15, "attempts": 0}})
    except Exception as exc:
        log.warning("Memory consolidation retry: %s", type(exc).__name__)
        await db.memory_jobs.update_one(claim, {"$set": {"lease": 0, "due": time.time() + 10 * job["attempts"]}})
    return True


async def loop(db):
    while True:
        try:
            if await run_one(db):
                continue
        except Exception as exc:
            log.warning("Memory worker unavailable: %s", type(exc).__name__)
        await asyncio.sleep(5)


async def start(db):
    global _worker
    await db.memory_jobs.create_index([("pending", 1), ("due", 1), ("lease", 1)])
    await db.memory_leases.create_index("expires", expireAfterSeconds=0)
    await db.memory_jobs.create_index("expires", expireAfterSeconds=0)
    if not _worker or _worker.done():
        _worker = asyncio.create_task(loop(db), name="memory-consolidation")


async def stop():
    if _worker:
        _worker.cancel()
        await asyncio.gather(_worker, return_exceptions=True)
