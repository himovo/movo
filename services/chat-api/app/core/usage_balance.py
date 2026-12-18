"""Optional single-window cache. Raw usage remains authoritative during writes."""
import os
from datetime import datetime, timedelta
from uuid import uuid4

from pymongo.errors import DuplicateKeyError, PyMongoError


def mode():
    return os.getenv("MOVO_USAGE_BALANCE", "off")


def key(tenant, user):
    return {"tenant": tenant, "user": user}


async def total(db, match, raw):
    if mode() not in ("shadow", "read"):
        return await raw()
    coll = db.usage_balances_v1
    identity = key(match["main_id"], match.get("user_id", ""))
    window = match["created_at"]
    now = datetime.utcnow()
    try:
        doc = await coll.find_one({"_id": identity})
        if doc and doc.get("writers"):
            if doc["touched"] < now - timedelta(minutes=5):
                await coll.delete_one({"_id": identity, "revision": doc["revision"]})
            return await raw()
        valid = (doc and doc.get("start") == window["$gte"] and doc.get("end") == window["$lt"]
                 and doc["checked"] > now - timedelta(minutes=15))
        if valid and mode() == "read":
            return int(doc["tokens"])
    except PyMongoError:
        return await raw()
    result = await raw()
    expected = {"_id": identity, "revision": doc["revision"] if doc else {"$exists": False}}
    update = {"tokens": result, "start": window["$gte"], "end": window["$lt"],
              "revision": uuid4().hex, "checked": now}
    try:
        if doc:
            updated = await coll.update_one(expected, {"$set": update})
            if updated.matched_count and valid and result != doc["tokens"]:
                import logging
                logging.getLogger(__name__).error("Usage balance reconciliation mismatch")
        else:
            await coll.insert_one(dict(update, _id=identity))
    except PyMongoError:
        pass
    return result


async def insert(db, record, persist):
    if mode() not in ("shadow", "read") or record.status == "failed":
        return await persist()
    coll = db.usage_balances_v1
    writer = uuid4().hex
    keys = [key(record.main_id, user) for user in dict.fromkeys(["", record.user_id])]
    try:
        for identity in keys:
            change = {"$addToSet": {"writers": writer},
                      "$set": {"revision": writer, "touched": datetime.utcnow()}}
            try:
                await coll.update_one({"_id": identity}, change, upsert=True)
            except DuplicateKeyError:
                await coll.update_one({"_id": identity}, change, upsert=True)
        await persist()
    except BaseException:
        # Ambiguous insert outcome: never apply a guessed delta.
        await coll.update_many({"_id": {"$in": keys}}, {"$unset": {"start": ""},
            "$pull": {"writers": writer}, "$set": {"revision": uuid4().hex}})
        raise
    at = record.created_at
    await coll.update_many({"_id": {"$in": keys}, "writers": writer}, [{"$set": {
        "revision": uuid4().hex,
        "writers": {"$setDifference": ["$writers", [writer]]},
        "tokens": {"$add": [{"$ifNull": ["$tokens", 0]}, {"$cond": [
            {"$and": [{"$lte": ["$start", at]}, {"$gt": ["$end", at]}]}, record.total_tokens, 0]}]},
    }}])
