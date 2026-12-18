"""Prepare a single turn. Persist only opaque references on its active binding."""
import asyncio
import logging
from datetime import datetime, timezone

from app.core.db import get_db
from app.product.extensions import get_product_extension
from .digest import identity
from .learning import eligible, private
from .personal import Personal
from .planner import plan

log = logging.getLogger(__name__)


async def bounded(job, timeout, fallback):
    try:
        return await asyncio.wait_for(job, timeout)
    except Exception as exc:
        log.warning("Memory step unavailable: %s", type(exc).__name__)
        return fallback


async def prepare(binding, user, text, message_id):
    active = binding.get("active_turn") or {}
    metadata = active.get("turn_metadata") or {}
    context = active.get("turn_context") or {}
    if (not user or user != binding.get("user_id") or user != metadata.get("initiator_user_id")
            or active.get("message_id") != message_id or context.get("product_execution")
            or context.get("knowledge_qa_enabled") or text.strip().startswith("/") or not text.strip()
            or not eligible("turn " + text)):
        return
    db = get_db()
    tenant = binding["tenant_id"]
    conversation = binding["conversation_id"]
    if not await private(db, tenant, user, conversation):
        return
    admitted = active.get("started_at") or datetime.now(timezone.utc)
    started = admitted.replace(tzinfo=timezone.utc).timestamp()
    event = identity(tenant, conversation, message_id)
    provider = get_product_extension().memory_provider
    store = Personal(db, tenant, user)

    async def personal():
        state = await store.active()
        if state and state.get("changed_at", 0) <= started:
            return await plan(store, state, binding, text, event)
        return {}

    async def external():
        if provider:
            return await provider.select(db, binding, user, text)
        return []

    personal_refs, external_refs = await asyncio.gather(
        bounded(personal(), 16, {}), bounded(external(), 12, []))
    if personal_refs or external_refs:
        await db.agent_kernel_bindings.update_one({
            "_id": binding["_id"], "tenant_id": tenant, "user_id": user,
            "current": True, "active_turn.message_id": message_id,
            "active_turn.status": "running",
        }, {"$set": {"active_turn.memory": {"personal": personal_refs, "external": external_refs}}})


async def prepare_memory(binding, user, text, message_id):
    await bounded(prepare(binding, user, text, message_id), 18, None)
