"""Periodically group related automatic notes, retaining their source details."""
import json
from .digest import directory, identity, line, selected
from .learning import extract, private
from .reconcile import clean


async def organize(store, version, binding):
    state = await store.active()
    if state.get("version") != version:
        return
    user = store.scope["user_id"]
    if not await private(store.db, binding["tenant_id"], user, binding["conversation_id"]):
        return
    candidates = [row for row in state["items"] if row["source"] == "automatic" and not row.get("sources")
                  and not row.get("core") and not row.get("uncertain")
                  and row.get("action") != "provisional" and row.get("kind") in (None, "experience", "decision")]
    if len(candidates) < 8:
        return
    groups = await extract(binding, user,
        'Consolidate related durable notes into concise summary lines in the original language. '
        'Group only facts about the same subject and context. Never merge conflicting claims. '
        'Keep identity and global preferences separate from task-specific notes. '
        'Return {"groups":[{"members":[integer indices, 2 to 5 per group],"headline":"one precise line"}]}. '
        'Leave unrelated entries untouched. Directory follows.',
        json.dumps(directory(candidates), ensure_ascii=False), personal=True)
    used, merged = set(), []
    for group in groups.get("groups", []):
        if not isinstance(group, dict):
            continue
        rows = selected(candidates, group.get("members"))
        ids = {row["id"] for row in rows}
        title = clean(group.get("headline"), 180)
        if (not title or len(rows) < 2 or used & ids or len({x.get("core") for x in rows}) > 1
                or any(line(x) == title for x in state["items"] + merged)):
            continue
        used.update(ids)
        merged.append({
            "id": identity(sorted(ids)), "source": "automatic", "core": rows[0].get("core", False),
            "headline": title, "content": title, "sources": rows,
        })
    if merged and await private(store.db, binding["tenant_id"], user, binding["conversation_id"]):
        state["items"] = [x for x in state["items"] if x["id"] not in used] + merged
        await store.commit(state)
