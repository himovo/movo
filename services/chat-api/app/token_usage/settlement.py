"""Crash-safe settlement on standalone MongoDB without multi-document transactions."""
from datetime import datetime
from hashlib import sha256
from uuid import uuid4

from app.core.billing import get_or_create_organization


async def settle(db, record):
    pending = {"request_id": record.request_id, "settlement_pending": True}
    logs = db.token_usage_logs
    tenant = record.main_id
    billable = tenant and tenant != "default" and record.total_tokens > 0
    if billable:
        org = await get_or_create_organization(tenant)
        identity = {"_id": org["_id"], "main_id": tenant}
        receipt = "usage_receipts_v1." + sha256(record.request_id.encode()).hexdigest()
        # Read the organization version BEFORE checking pending. Finalization
        # rotates it, fencing delayed consumers even after receipt removal.
        for _ in range(10):
            org = await db.organizations.find_one(identity, {
                "tier": 1, "is_own_model": 1, "usage_version_v1": 1, receipt: 1})
            if not org:
                raise RuntimeError("Missing billing organization")
            if org.get("usage_receipts_v1"):
                break
            if not await logs.find_one(pending, {"_id": 1}):
                break
            update = {"$set": {receipt: True, "usage_version_v1": uuid4().hex}}
            if org.get("tier") == "free" or not org.get("is_own_model", False):
                update["$inc"] = {"used_points": record.total_tokens}
                update["$set"]["updated_at"] = datetime.utcnow()
            result = await db.organizations.update_one({
                **identity, "usage_version_v1": org.get("usage_version_v1"),
                "tier": org.get("tier"), "is_own_model": org.get("is_own_model")}, update)
            if result.matched_count:
                break
        else:
            raise RuntimeError("Settlement contention")
    won = await logs.update_one(pending, {"$unset": {"settlement_pending": ""},
                                         "$set": {"settled_at": datetime.utcnow()}})
    if billable:
        await db.organizations.update_one({**identity, receipt: True}, {
            "$unset": {receipt: ""}, "$set": {"usage_version_v1": uuid4().hex}})
    await logs.update_one({"request_id": record.request_id}, {"$unset": {"settlement_due": ""}})
    return bool(won.matched_count)


async def settle_batch(db, records):
    """Settle one tenant in bounded batches. Return only records won by this caller."""
    tenant = records[0].main_id
    if not tenant or tenant == "default" or any(r.main_id != tenant or r.total_tokens <= 0 for r in records):
        return [r for r in records if await settle(db, r)]
    logs = db.token_usage_logs
    receipts = {r.request_id: sha256(r.request_id.encode()).hexdigest() for r in records}
    ids = {"$in": list(receipts)}
    pending = {"main_id": tenant, "request_id": ids, "settlement_pending": True}
    org = await get_or_create_organization(tenant)
    identity = {"_id": org["_id"], "main_id": tenant}
    seen = org.get("usage_receipts_v1", {})
    active = set(await logs.distinct("request_id", pending))
    fresh = [r for r in records if r.request_id in active and receipts[r.request_id] not in seen]
    if fresh:
        changes = {"usage_receipts_v1." + receipts[r.request_id]: True for r in fresh}
        changes["usage_version_v1"] = uuid4().hex
        update = {"$set": changes}
        if org.get("tier") == "free" or not org.get("is_own_model", False):
            update["$inc"] = {"used_points": sum(r.total_tokens for r in fresh)}
            changes["updated_at"] = datetime.utcnow()
        won = await db.organizations.update_one({
            **identity, "usage_version_v1": org.get("usage_version_v1"),
            "tier": org.get("tier"), "is_own_model": org.get("is_own_model")}, update)
        if not won.matched_count:
            return [r for r in records if await settle(db, r)]
    claim = uuid4().hex
    await logs.update_many(pending, {"$unset": {"settlement_pending": ""},
        "$set": {"settled_at": datetime.utcnow(), "settlement_claim": claim}})
    winners = set(await logs.distinct("request_id", {"request_id": ids, "settlement_claim": claim}))
    await db.organizations.update_one(identity, {
        "$unset": {"usage_receipts_v1." + value: "" for value in receipts.values()},
        "$set": {"usage_version_v1": uuid4().hex}})
    await logs.update_many({"request_id": ids}, {"$unset": {"settlement_due": ""}})
    return [r for r in records if r.request_id in winners]
