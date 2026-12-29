"""Read one approval in the same tenant, action, speaker and native session."""

from app.enterprise_capabilities.tools.repository import EnterpriseToolRepository


async def approval_status(db, binding, user, message, action):
    row = await db[EnterpriseToolRepository.APPROVALS].find_one({
        "action_id": action, "message_id": message, "tenant_id": binding["tenant_id"],
        "user_id": user, "conversation_id": binding["conversation_id"],
        "kernel_session_id": binding["kernel_session_id"],
    }, {"status": 1})
    return (row or {}).get("status", "unknown")


async def with_approval(receipt, db, binding, user, message):
    action = receipt.pop("enterprise_approval_id", None)
    if action:
        receipt["approval_status"] = await approval_status(db, binding, user, message, action)
    return receipt
