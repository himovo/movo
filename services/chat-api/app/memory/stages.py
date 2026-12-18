"""Rollout extraction, strict evidence validation and scoped consolidation."""
import json
from .digest import directory, identity, leaves
from .organize import organize
from .lease import consolidation
from .evidence import history, batches
from .learning import extract, private
from .personal import Personal
from .prompts import STAGE_ONE, STAGE_TWO
from .reconcile import apply, clean


async def stage_one(db, job, *, work=False, after=0):
    binding = job["binding"]
    user = binding["user_id"]
    summary, signals = "", []
    rows = history(db, binding, after, job["through"], epoch=job["epoch"], work=work)
    async for batch in batches(rows):
        if not work:
            state = await Personal(db, binding["tenant_id"], user).active()
            if not state or state.get("changed_at", 0) != job["epoch"]:
                return "", []
        if not await private(db, binding["tenant_id"], user, binding["conversation_id"]):
            return "", []
        result = await extract(binding, user, STAGE_ONE + (
            " Extract only anonymizable, confirmed reusable professional methods and feedback. "
            "Exclude personal details. Never infer a method from a bare confirmation." if work else ""
        ), json.dumps({"previous": summary, "conversation": batch}, ensure_ascii=False), personal=not work)
        summary = clean(result.get("rollout_summary"), 1300) or summary
        for raw in result.get("raw_memory", []) or []:
            if not isinstance(raw, dict) or type(raw.get("seq")) is not int:
                continue
            seq = raw["seq"]
            if seq <= job.get("watermark", 0):
                continue
            quote = clean(raw.get("quote"), 240)
            row = next((x for x in batch if x["seq"] == seq and quote and
                        quote in " ".join(x["user"].split())), None)
            if not row:
                continue
            outcome = raw.get("outcome")
            if outcome not in ("success", "partial", "fail", "uncertain"):
                outcome = "uncertain"
            signals.append({"seq": seq, "quote": quote, "at": row["at"],
                            "situation": clean(raw.get("situation"), 300),
                            "signal": clean(raw.get("signal"), 500), "outcome": outcome})
    return summary, signals


async def personal_job(db, job):
    binding = job["binding"]
    tenant, user = binding["tenant_id"], binding["user_id"]
    store = Personal(db, tenant, user)
    state = await store.active()
    if not state or state.get("changed_at", 0) != job["epoch"]:
        return
    summary, signals = await stage_one(db, job, after=job["epoch"])
    async with consolidation(db, tenant, "personal", user):
        await merge(store, job, summary, signals)


async def merge(store, job, summary, signals):
    binding = job["binding"]
    signals.sort(key=lambda x: x["seq"])
    for offset in range(0, len(signals), 12):
        await reconcile_batch(store, job, summary, signals[offset:offset + 12], offset)
    state = await store.active()
    if not state or state.get("changed_at", 0) != job["epoch"]:
        return
    learned = state.get("learned", 0)
    if learned >= state.get("organized", 0) + 12:
        state["organized"] = learned
        await store.commit(state)
        await organize(store, state["version"], binding)


async def reconcile_batch(store, job, summary, signals, offset):
    binding = job["binding"]
    tenant, user, session = (binding[k] for k in ("tenant_id", "user_id", "conversation_id"))
    state = await store.active()
    if not state or state.get("changed_at", 0) != job["epoch"]:
        return
    event = identity(job["_id"], job["through"], offset)
    items = state["items"]
    if any(x.get("event") == event for x in leaves(items)):
        return
    response = await extract(binding, user, STAGE_TWO, json.dumps({
        "rollout_summary": summary, "evidence": signals, "directory": directory(leaves(items)),
    }, ensure_ascii=False), personal=True)
    evidence = {}
    for signal in signals:
        seq = signal["seq"]
        row = evidence.setdefault(seq, {**signal, "user": ""})
        row["user"] += "\n" + signal["quote"]
    updated, changes = apply(items, response.get("facts"), event, session, evidence)
    if not changes or not await private(store.db, tenant, user, session):
        return
    state["items"] = updated
    state["learned"] = state.get("learned", 0) + len(changes)
    await store.commit(state)
