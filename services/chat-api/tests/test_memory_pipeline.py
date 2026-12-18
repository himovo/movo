import json
from datetime import datetime, timezone
from types import SimpleNamespace
from bson import ObjectId
from app.memory import jobs, stages
from app.memory.personal import Personal
from app.memory.reconcile import apply
from app.memory.digest import profile


def test_evidence_watermark_and_consent(real_mongo_db, monkeypatch):
    run, db = real_mongo_db.run, real_mongo_db.db
    sid = ObjectId()
    run(db.chat_sessions.insert_one(dict(_id=sid, main_id="t", user_id="u")))
    store = Personal(db, "t", "u")
    run(store.change(0, "enable"))
    binding = dict(tenant_id="t", user_id="u", conversation_id=str(sid), model_instance_id="m")
    monkeypatch.setattr(jobs, "get_product_extension", lambda: SimpleNamespace(memory_provider=None))

    def turn(seq, text, answer):
        now = datetime.now(timezone.utc)
        binding["active_turn"] = dict(message_id=str(seq), started_at=now,
                                      turn_metadata={"initiator_user_id": "u"})
        for offset, role, content in [(1, "user", text), (0, "assistant", answer)]:
            run(db.chat_messages.insert_one(dict(session_id=sid, main_id="t", user_id="u", runtime_owner="dsh",
                                                  seq=seq-offset, role=role, content=content, created_at=now,
                                                  message_id=str(seq-offset))))
        run(jobs.enqueue(db, binding, "completed"))

    turn(2, "Old preference", "Old answer")
    run(store.change(1, "disable"))
    turn(4, "Private while disabled", "Do not replay")
    run(store.change(2, "enable"))
    turn(6, "Draft minutes", "Decisions first")
    turn(8, "Use that from now on", "Okay")
    seen = []

    async def model(binding, user, prompt, text, **kwargs):
        data = json.loads(text)
        if "conversation" in data:
            seen.extend(data["conversation"])
            return {"rollout_summary": "Decisions first", "raw_memory": [
                dict(seq=8, quote="Use that", signal="Decisions first", outcome="success"),
                dict(seq=6, quote="Decisions first", signal="Assistant claim")]}
        assert len(data["evidence"]) == 1
        return {"facts": [dict(seq=8, action="add", kind="preference", core=True,
                               headline="Decisions first", quote="Use that")]}

    monkeypatch.setattr(stages, "extract", model)
    run(db.memory_jobs.update_many({}, {"$set": {"due": 0}}))
    assert run(jobs.run_one(db)) and run(jobs.run_one(db))
    assert [x["seq"] for x in seen] == [6, 8]
    assert seen[0]["assistant"] == "Decisions first"
    assert profile(run(store.active())) == ["Decisions first"]
    run(jobs.enqueue(db, binding, "completed"))
    run(db.memory_jobs.update_many({}, {"$set": {"due": 0, "lease": 10**11}}))
    assert not run(jobs.run_one(db))
    run(db.memory_jobs.update_many({}, {"$set": {"lease": 0}}))
    assert run(jobs.run_one(db)) and len(seen) == 2


def test_conflict_and_group_member_correction():
    old = dict(id="first", source="automatic", at=10, content="Use tables", core=True)
    other = dict(id="other", source="automatic", content="Include dates")
    items = [dict(id="group", content="Grouped", sources=[old, other])]
    fact = dict(action="conflict", replace=0, headline="Undecided format", quote="unsure", kind="preference", core=True)

    def reconcile(rows, at):
        return apply(rows, [fact], "evt", "session", {0: {"user": "unsure", "at": at}})

    assert not reconcile(items, 9)[1]
    assert not reconcile([dict(old, source="manual")], 12)[1]
    result, saved = reconcile(items, 12)
    assert saved[0]["uncertain"] and other in result
    assert "Use tables" not in str(result) and profile({"items": result}) == ["Include dates"]


def test_consolidation_is_scoped_and_recovers(real_mongo_db):
    import pytest
    from app.memory.lease import Busy, consolidation

    async def exercise(db):
        async with consolidation(db, "t", "personal", "u"):
            with pytest.raises(Busy):
                async with consolidation(db, "t", "personal", "u"):
                    pytest.fail("second owner admitted")
            async with consolidation(db, "t", "personal", "other"):
                assert await db.memory_leases.count_documents({}) == 2
        assert await db.memory_leases.count_documents({}) == 0

    real_mongo_db.run(exercise(real_mongo_db.db))
