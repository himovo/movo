from app.core.quota_policy import USER_QUOTA_LOG_COLLECTION, USER_QUOTA_POLICY_COLLECTION, utc_now


async def restore_default(db, main_id, user_id, actor, default, reason):
    policy = await db[USER_QUOTA_POLICY_COLLECTION].find_one_and_delete(
        {"main_id": main_id, "scope_type": "user", "scope_id": user_id}
    )
    if not policy:
        return
    before = int(policy.get("quota_tokens") or 0)
    after = int(default.get("quota_tokens") or 0)
    await db[USER_QUOTA_LOG_COLLECTION].insert_one({
        "main_id": main_id, "user_id": user_id, "action": "restore_default",
        "before_quota_tokens": before, "after_quota_tokens": after, "delta_tokens": after - before,
        "reason": reason.strip(), "operator": str(actor.get("username") or ""), "created_at": utc_now(),
    })
