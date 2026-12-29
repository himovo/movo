"""Run- and speaker-bound admission and publication on a real Mongo database."""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI

from app.dsh_runtime.conversation.participants_repository import SessionParticipantsRepository
from app.dsh_runtime.events.repository import KernelEventRepository
from app.dsh_runtime.model_gateway.token import ModelGatewayTokenService
from app.dsh_runtime.session_live import public_execution_event
from app.dsh_runtime.steering import access, contracts, revalidate, service
from app.dsh_runtime.steering.projection import archive


def test_claim_and_receipts(real_mongo_db, monkeypatch):
    real_mongo_db.run(_exercise(real_mongo_db.db, monkeypatch))


async def _exercise(db, monkeypatch):
    tenant, user, session, run = "tenant", str(ObjectId()), str(ObjectId()), "run"
    monkeypatch.setenv("MOVO_DSH_STEERING", "1")
    members = SessionParticipantsRepository(db)
    await members.add(tenant_id=tenant, conversation_id=session, user_id=user)
    await db.end_users.insert_one({"_id": ObjectId(user), "main_id": tenant, "status": "active"})
    await db.chat_sessions.insert_one({
        "_id": ObjectId(session), "main_id": tenant, "user_id": "owner",
        "active_run": {"message_id": run, "initiator_user_id": user, "status": "running"},
    })
    binding = dict(tenant_id=tenant, user_id=user, conversation_id=session, kernel_session_id="sid",
                   current=True, profile_version="v", model_instance_id="model", execution_location="server",
                   active_turn={"message_id": run, "status": "running", "turn_metadata": {"initiator_user_id": user}})
    await db.agent_kernel_bindings.insert_one(binding)
    app = FastAPI()
    app.include_router(revalidate.router)
    tokens = ModelGatewayTokenService("testing-only-claim-secret")
    policy = AsyncMock()
    monkeypatch.setattr(revalidate, "get_db", lambda: db)
    monkeypatch.setattr(revalidate, "_token_service", lambda: tokens)
    monkeypatch.setattr(revalidate, "assert_quota_available", AsyncMock())
    monkeypatch.setattr(revalidate, "dsh_runtime_application",
                        SimpleNamespace(require_topic_admission=lambda: SimpleNamespace(require=policy)))
    endpoint = "/internal/dsh/model/generate/steering-check"

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        async def check(**kwargs):
            scope = {"tenant_id": tenant, "user_id": user, "profile_version": "v", "model_instance_id": "model"}
            token = tokens.issue(**{**scope, **kwargs})
            response = await client.post(endpoint, headers={"Authorization": "Bearer " + token},
                                         json={"session_id": "sid", "run_id": run, "text": "content"})
            return response.status_code

        assert await check() == 200
        policy.assert_awaited_once_with(main_id=tenant, user_id=user, text="content")
        for bad in ({"user_id": ""}, {"user_id": str(ObjectId())}, {"profile_version": "wrong"},
                    {"model_instance_id": "wrong"}, {"tenant_id": "wrong"}):
            assert await check(**bad) == 403
        await db.end_users.update_one({}, {"$set": {"status": "disabled"}})
        assert await check() == 403
        await db.end_users.update_one({}, {"$set": {"status": "active"}})
        policy.side_effect = PermissionError()
        assert await check() == 403

        async def revoke(**kwargs):
            await members.remove(session, tenant_id=tenant, user_id=user)

        policy.side_effect = revoke
        assert await check() == 403
        item = SimpleNamespace(**binding, action_id="a", message_id=run, status="pending")
        tools = SimpleNamespace(list_pending=AsyncMock(return_value=[item]), decide=AsyncMock())
        result = await service.resolve_approval(SimpleNamespace(require_tools=lambda: tools),
                                                binding, user, run, "a", db=db)
        assert result == "changed"
        tools.decide.assert_not_awaited()

    await members.add(tenant_id=tenant, conversation_id=session, user_id=user)
    monkeypatch.setenv("MOVO_DSH_STEERING_SHARED", "0")
    with pytest.raises(PermissionError):
        await access.target(db, tenant, user, session, run, new_input=True)
    await db.chat_sessions.update_one({}, {"$unset": {"active_run": ""}})
    await db.agent_kernel_bindings.update_one({}, {"$set": {"active_turn.status": "completed"}})
    assert await access.target(db, tenant, user, session, run, receipt=True)
    with pytest.raises(access.Conflict):
        await access.target(db, tenant, "owner", session, run, receipt=True)

    # Replay and history must not expose replaced input, object paths or nested metadata.
    rows = []
    for i, phase in enumerate(["queued", "withdrawn", "incorporated"], start=1):
        row = dict(tenant_id=tenant, message_id=run, stream_seq=i, item_kind="steering",
                   type="item.completed" if i > 1 else "item.started", payload={
                       "phase": phase, "steering_id": "s", "text": "kept" if i == 3 else "redacted",
                       "attachments": [{"filename": "file", "object_path": "redacted"}],
                       "references": ["name", {"data": "redacted"}],
                   })
        rows.append(row)
    await db.kernel_event_projections.insert_many(rows)
    replay = await KernelEventRepository(db).all_for_message(run, tenant_id=tenant, user_id="owner")
    for records in (replay, archive(rows)[0], [public_execution_event(row) for row in rows]):
        assert "redacted" not in str(records)
        assert records[-1]["payload"]["text"] == "kept"


def test_rollout(monkeypatch):
    monkeypatch.setenv("MOVO_DSH_STEERING", "1")
    contracts.guard_capabilities(True, True)
    monkeypatch.setenv("MOVO_DSH_STEERING_APPROVAL", "0")
    with pytest.raises(PermissionError):
        contracts.guard_capabilities(False, True)
    monkeypatch.setenv("MOVO_DSH_STEERING_FILES", "0")
    with pytest.raises(PermissionError):
        contracts.guard_capabilities(True, False)
    contracts.guard_capabilities(False, False)


def test_recovery_snapshot_skips_committed_prefix_and_keeps_distinct_transitions(real_mongo_db):
    async def scenario():
        repo = KernelEventRepository(real_mongo_db.db)
        await real_mongo_db.db.kernel_event_inbox.insert_many([
            {"kernel_session_id": "s", "tenant_id": "t", "message_id": "r", "event_id": key,
             "kernel_event": {"source": {"native_event_type": kind}, "payload": {"native_seq": seq}}}
            for key, kind, seq in [("start", "turn/start", 1), ("queued", "movo/steering", 3)]
        ])

        def event(key, kind, seq, native="movo/steering"):
            return SimpleNamespace(event_id=key, type=kind, payload={"run_id": "r", "native_seq": seq},
                                   source=SimpleNamespace(native_event_type=native))

        batch = [event("renumbered", "turn.started", 1, "turn/start"), event("queued", "user.steering", 3),
                 event("claimed", "user.steering", 4), event("other", "user.steering", 4),
                 event("delta", "agent.message.delta", None), event("end", "turn.completed", 8, "turn/end")]
        remaining = await repo.unpersisted_turn(batch, "s", "r", "t")
        assert [row.event_id for row in remaining] == ["claimed", "other", "end"]

    real_mongo_db.run(scenario())


def test_tool_scope_is_run_local_and_never_truncates_initial_files(real_mongo_db, monkeypatch):
    from app.dsh_runtime.steering import tool_scope

    async def scenario(db):
        await db.agent_kernel_bindings.insert_one({
            "kernel_session_id": "s", "tenant_id": "t", "current": True,
            "active_turn": {"message_id": "m", "status": "running"},
        })
        await db.chat_uploads.insert_one({"_id": "u/key", "main_id": "t", "user_id": "u", "filename": "a.pdf"})
        request = revalidate.Claim(session_id="s", run_id="m", size=3, uploads=[
            {"filename": "a.pdf", "object_path": "u/key", "content_type": "application/pdf", "size": 3}],
            knowledge_references=[{"scope": "personal", "kind": "document", "source_id": "doc"}])
        with pytest.raises(PermissionError):
            await tool_scope.grant(db, request, "t", "v")
        handle = (await tool_scope.grant(db, request, "t", "u"))["resource_handle"]
        turn = (await db.agent_kernel_bindings.find_one({}))["active_turn"]
        context = {"documents": [{}] * 20}
        resolve = AsyncMock(return_value=[{"source_id": "doc"}])
        monkeypatch.setattr(tool_scope, "admit_references", resolve)
        speaker = SimpleNamespace(tenant_id="t", user_id="u")
        await tool_scope.extend_context(context, turn, [handle, handle], speaker)
        assert len(context["documents"]) == 21 and context["documents"][-1]["filename"] == "a.pdf"
        assert context["knowledge_references"] == [{"source_id": "doc"}]
        with pytest.raises(PermissionError):
            await tool_scope.extend_context({}, {}, [handle], speaker)
        with pytest.raises(PermissionError):
            await tool_scope.extend_context({}, turn, [handle], SimpleNamespace(user_id="other"))
    real_mongo_db.run(scenario(real_mongo_db.db))
