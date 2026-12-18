from __future__ import annotations

import os

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from app.core.config import settings
from app.core.report_capacity import reporting

_reports = None

_client: AsyncIOMotorClient | None = None
_db: AsyncIOMotorDatabase | None = None


def init_db() -> None:
    global _client, _db, _reports
    server_selection_timeout_ms = int(os.getenv("MONGODB_SERVER_SELECTION_TIMEOUT_MS", "5000"))
    connect_timeout_ms = int(os.getenv("MONGODB_CONNECT_TIMEOUT_MS", "5000"))
    socket_timeout_ms = int(os.getenv("MONGODB_SOCKET_TIMEOUT_MS", "10000"))
    pool = {}
    if os.getenv("MONGODB_MAX_POOL_SIZE"):
        pool["maxPoolSize"] = int(os.environ["MONGODB_MAX_POOL_SIZE"])
    if os.getenv("MONGODB_POOL_WAIT_MS"):
        pool["waitQueueTimeoutMS"] = int(os.environ["MONGODB_POOL_WAIT_MS"])
    _client = AsyncIOMotorClient(
        settings.mongodb_uri,
        serverSelectionTimeoutMS=server_selection_timeout_ms,
        connectTimeoutMS=connect_timeout_ms,
        socketTimeoutMS=socket_timeout_ms,
        **pool,
    )
    _db = _client[settings.mongodb_db]
    _reports = AsyncIOMotorClient(
        settings.mongodb_uri, connect=False, maxPoolSize=max(1, int(os.getenv("MOVO_REPORT_POOL_SIZE", "8"))),
        serverSelectionTimeoutMS=server_selection_timeout_ms, connectTimeoutMS=connect_timeout_ms,
        socketTimeoutMS=socket_timeout_ms, waitQueueTimeoutMS=1000,
    )


def close_db() -> None:
    global _client, _db, _reports
    if _reports is not None:
        _reports.close()
        _reports = None
    if _client is not None:
        _client.close()
    _client = None
    _db = None


def get_db() -> AsyncIOMotorDatabase:
    if _db is None:
        init_db()
    if _db is None:
        raise RuntimeError("MongoDB is not initialized")
    return _reports[settings.mongodb_db] if reporting.get() and _reports is not None else _db
