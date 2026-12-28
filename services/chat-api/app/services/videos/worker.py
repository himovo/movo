"""Recoverable Mongo queue. A submission with an ambiguous outcome must never be replayed."""
import asyncio
import logging
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx
from pymongo import ReturnDocument
from app.services.media_usage import usage_row
from app.utils.oss_uploader import AliyunOSSUploader
from .jobs import allowed, fingerprint, resolve
from .provider import parse, request
from .inputs import source_url
from .transfer import download
from .recovery import error_code, refresh_source

LOG = logging.getLogger(__name__)
ACTIVE = ["queued", "preparing", "running", "saving", "submitting"]


def now():
    return datetime.now(timezone.utc)


async def process(db, task):
    tenant, user = task["main_id"], task["user_id"]
    guard = {"_id": task["_id"], "lease": task["lease"]}

    async def update(status, delay=0, **fields):
        fields.update(status=status, due=now() + timedelta(seconds=delay))
        unset = {"lease": "", "frame": ""}
        if status == "completed":
            unset["last_error"] = ""
        if status not in ACTIVE:
            unset.update(source="", prompt="")
        await db.video_tasks.update_one(guard, {"$set": fields, "$unset": unset})

    if task["status"] == "submitting":
        return await update("uncertain")
    admin = "admin" in task
    if task["status"] in ("queued", "preparing") and not admin and not await allowed(tenant, user):
        return await update("failed")
    config = await resolve(tenant, user, task["model_id"], admin=admin)
    if not config or (task.get("fingerprint") and task["fingerprint"] != fingerprint(config)):
        if task["status"] == "saving":
            raise ValueError("model_configuration_changed")
        return await update("failed")
    settings = config["media"]["video"]
    if task["status"] != "saving" and (now() - task["created_at"].replace(tzinfo=timezone.utc)).total_seconds() > settings["timeout"]:
        return await update("timed_out")
    async with httpx.AsyncClient(timeout=45, follow_redirects=False) as client:
        if task["status"] == "saving":
            if not task.get("source"):
                task["source"] = await refresh_source(client, config, task)
            path = await download(client, config, task)
            result = {"object_path": path, "errors": 0}
            if admin:
                result["test_url"] = AliyunOSSUploader().sign_url(path)
            return await update("completed", **result)
        frame = task.get("frame")
        video_url = None
        if task.get("source_id") and task["status"] in ("queued", "preparing"):
            # Stop accepting cancellations before transferring source material.
            preparing = await db.video_tasks.update_one(
                {**guard, "status": task["status"]}, {"$set": {"status": "preparing"}})
            if not preparing.matched_count:
                return
            task["status"] = "preparing"
            video_url = await source_url(db, client, config, task)
        method, url, kwargs = request(config, task, (frame["data"], frame["mime"]) if frame else None, video_url)
        if method == "POST":
            claimed = await db.video_tasks.update_one({**guard, "status": {"$in": ["queued", "preparing"]}},
                                                       {"$set": {"status": "submitting"}})
            if not claimed.matched_count:
                return
            task["status"] = "submitting"
        response = await client.request(method, url, **kwargs)
        if response.status_code in (400, 401, 403, 404, 422):
            return await update("failed")
        response.raise_for_status()
        result = parse(config, response.json(), task.get("provider_id"))
    status = result.pop("status")
    if status == "failed":
        return await update(status)
    card = task.get("card", config["media"].get("videoRate"))
    result.update(card=card, model=config["model_name"], fingerprint=fingerprint(config))
    if status == "saving":
        resolution = result.pop("actual_resolution") or task.get("resolution") or settings.get("resolution")
        seconds = result.get("seconds")
        if seconds is not None:
            seconds = float(seconds)
        result.update(seconds=seconds, resolution=resolution, errors=0)
        row = usage_row({**config, "media": {"videoRate": card}}, "video", user,
                        inputs=result["usage"].get("input_video_duration", task.get("input_seconds", 0)),
                        outputs=seconds,
                        resolution=resolution, usage=result.pop("usage"))
        await db.media_usage.update_one({"_id": "video:" + task["_id"]}, {"$setOnInsert": row}, upsert=True)
    await update(status, settings["interval"] if status == "running" else 0, **result)


async def record_failure(db, task, exc):
    phase = task["status"]
    code = error_code(exc)
    retry = phase in {"running", "saving"} and task.get("errors", 0) < 5
    terminal = {"saving": "save_failed", "submitting": "uncertain"}.get(phase, "failed")
    fields = dict(status=phase if retry else terminal, due=now() + timedelta(seconds=20), last_error=code)
    unset = {"lease": "", "frame": "", "prompt": ""}
    if phase == "saving" and task.get("provider_id"):
        # Refresh an expired signed link via the existing task, never via POST.
        if not retry or code in {"http_401", "http_403", "http_404", "http_410"}:
            unset["source"] = ""
    elif phase == "saving" and not retry:
        fields["source_expires"] = task["created_at"].replace(tzinfo=timezone.utc) + timedelta(hours=24)
    LOG.warning("video_job_failed task=%s phase=%s error=%s retry=%s", task["_id"], phase, code, retry)
    await db.video_tasks.update_one(
        {"_id": task["_id"], "lease": task["lease"]},
        {"$set": fields, "$inc": {"errors": 1}, "$unset": unset},
    )


async def step(db):
    task = await db.video_tasks.find_one_and_update(
        {"status": {"$in": ACTIVE}, "due": {"$lte": now()}},
        {"$set": {"lease": uuid4().hex, "due": now() + timedelta(minutes=5)}},
        sort=[("due", 1)], return_document=ReturnDocument.AFTER)
    if not task:
        return False
    try:
        await asyncio.wait_for(process(db, task), timeout=240)
    except Exception as exc:
        await record_failure(db, task, exc)
    return True


async def run(db):
    cleanup_due = now()
    while True:
        try:
            if now() >= cleanup_due:
                cleanup_due = now() + timedelta(minutes=15)
                await db.video_tasks.update_many(
                    {"status": "save_failed", "source_expires": {"$lte": now()}},
                    {"$unset": {"source": "", "source_expires": ""}},
                )
            if await step(db):
                continue
        except Exception:
            LOG.exception("Video worker unavailable")
        await asyncio.sleep(3)


async def start(db):
    await db.video_tasks.create_index([("status", 1), ("due", 1)])
    await db.video_tasks.create_index([("source_expires", 1)], sparse=True)
    await db.video_tasks.create_index([("main_id", 1), ("user_id", 1), ("created_at", -1)])
    await db.video_tasks.create_index([("main_id", 1), ("user_id", 1), ("session", 1), ("created_at", -1)])
    await db.media_usage.create_index([("main_id", 1), ("created_at", -1)])
    return [asyncio.create_task(run(db)) for _ in range(2)]
