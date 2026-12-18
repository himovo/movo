from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import socket
import uuid
from datetime import datetime, timedelta
from typing import Any

from pymongo import ReturnDocument

from app.core.db import get_db
from .models import BOT_LEASE_COLLECTION, CONNECTOR_COLLECTION
from .runtime_registry import runtime_connector_registry
from .store import decrypt_connector_secrets

logger = logging.getLogger(__name__)
LEASE_TTL_SECONDS = 35
RECONCILE_INTERVAL_SECONDS = 10


def _connector_fingerprint(doc: dict[str, Any], secrets: dict[str, str]) -> str:
    material = json.dumps(
        {
            "provider": doc.get("provider"),
            "config": doc.get("config"),
            "bot": {k: v for k, v in dict(doc.get("bot") or {}).items() if k != "runtime_status"},
            "sso": doc.get("sso"),
            "secrets": secrets,
        },
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


class ConnectorBotSupervisor:
    """Supervises persistent bot workers across tenants with MongoDB lease coordination."""

    def __init__(self) -> None:
        self._instance_id = f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"
        self._workers: dict[str, tuple[str, asyncio.Task[None]]] = {}
        self._loop_task: asyncio.Task[None] | None = None

    def start(self) -> None:
        if self._loop_task is None or self._loop_task.done():
            self._loop_task = asyncio.create_task(self._reconcile_loop())

    async def stop(self) -> None:
        if self._loop_task is not None:
            self._loop_task.cancel()
            try:
                await self._loop_task
            except asyncio.CancelledError:
                pass
            self._loop_task = None
        for cid in list(self._workers):
            await self._stop_worker(cid)

    async def _try_acquire_or_renew_lease(self, connector_id: str) -> bool:
        now = datetime.utcnow()
        expires = now + timedelta(seconds=LEASE_TTL_SECONDS)
        col = get_db()[BOT_LEASE_COLLECTION]
        try:
            doc = await col.find_one_and_update(
                {
                    "_id": connector_id,
                    "$or": [
                        {"owner": self._instance_id},
                        {"expires_at": {"$lte": now}},
                    ],
                },
                {
                    "$set": {"owner": self._instance_id, "updated_at": now, "expires_at": expires},
                    "$setOnInsert": {"created_at": now},
                },
                upsert=True,
                return_document=ReturnDocument.AFTER,
            )
            return bool(doc and doc.get("owner") == self._instance_id)
        except Exception:
            return False

    async def _release_lease(self, connector_id: str) -> None:
        try:
            await get_db()[BOT_LEASE_COLLECTION].delete_one(
                {"_id": connector_id, "owner": self._instance_id}
            )
        except Exception:
            pass

    async def _stop_worker(self, connector_id: str) -> None:
        entry = self._workers.pop(connector_id, None)
        if entry is not None:
            _, task = entry
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        await self._release_lease(connector_id)

    def _build_worker_task(self, doc: dict[str, Any], secrets: dict[str, str]) -> asyncio.Task[None] | None:
        provider = str(doc.get("provider") or "")
        bot_adapter = runtime_connector_registry.get_bot(provider)
        if bot_adapter is None:
            return None
        return bot_adapter.create_ws_task(doc, secrets)

    async def reconcile_once(self) -> None:
        rows = await get_db()[CONNECTOR_COLLECTION].find(
            {
                "enabled": True,
                "bot.enabled": True,
                "bot.transport_mode": "websocket",
            }
        ).to_list(length=500)
        desired_ids: set[str] = set()

        for doc in rows:
            cid = str(doc.get("_id") or "")
            if not cid:
                continue
            if not await self._try_acquire_or_renew_lease(cid):
                continue
            desired_ids.add(cid)
            secrets = decrypt_connector_secrets(doc)
            fp = _connector_fingerprint(doc, secrets)
            existing = self._workers.get(cid)
            if existing is not None:
                old_fp, old_task = existing
                if old_fp == fp and not old_task.done():
                    continue
                await self._stop_worker(cid)
                await self._try_acquire_or_renew_lease(cid)

            task = self._build_worker_task(doc, secrets)
            if task is not None:
                self._workers[cid] = (fp, task)

        for running_id in list(self._workers):
            if running_id not in desired_ids:
                await self._stop_worker(running_id)

    async def _reconcile_loop(self) -> None:
        while True:
            try:
                await self.reconcile_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Connector bot supervisor reconcile error: %s", exc)
            await asyncio.sleep(RECONCILE_INTERVAL_SECONDS)


connector_bot_supervisor = ConnectorBotSupervisor()
