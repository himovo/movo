"""Serialize consolidation within one memory owner, never across unrelated tenants."""
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from pymongo.errors import DuplicateKeyError
from .digest import identity


class Busy(Exception):
    pass


@asynccontextmanager
async def consolidation(db, tenant, branch, owner):
    key = identity(tenant, branch, owner)
    token = uuid4().hex
    now = datetime.now(timezone.utc)
    # Longer than the enclosing worker deadline. A dead process cannot hold it forever.
    try:
        await db.memory_leases.update_one(
            {"_id": key, "expires": {"$lte": now}},
            {"$set": {"token": token, "expires": now + timedelta(seconds=210)}}, upsert=True)
    except DuplicateKeyError as exc:
        raise Busy() from exc
    try:
        yield
    finally:
        await db.memory_leases.delete_one({"_id": key, "token": token})
