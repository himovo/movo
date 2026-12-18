"""Immediate explicit saves and semantic selection before the first answer."""
import json
from datetime import datetime, timezone
from .digest import directory, leaves, selected
from .learning import extract, private
from .prompts import FAST
from .reconcile import apply


async def plan(store, state, binding, text, event):
    user = store.scope["user_id"]
    items = state["items"]
    entries = leaves(items)
    prior = [x["id"] for x in entries if x.get("event") == event]
    if prior:
        return {"saved": prior, "read": []}
    response = await extract(binding, user, FAST, json.dumps({
        "message": text, "directory": directory(entries),
    }, ensure_ascii=False), personal=True)
    reads = selected(entries, response.get("read"))
    admitted = binding["active_turn"].get("started_at") or datetime.now(timezone.utc)
    evidence = {0: {"user": text, "at": admitted.replace(tzinfo=timezone.utc).timestamp()}}
    updated, saved = apply(items, response.get("facts"), event, binding["conversation_id"], evidence)
    if saved:
        if not await private(store.db, binding["tenant_id"], user, binding["conversation_id"]):
            return {}
        state["items"] = updated
        state["learned"] = state.get("learned", 0) + len(saved)
        await store.commit(state)
    return {"read": [x["id"] for x in reads], "saved": [x["id"] for x in saved]}
