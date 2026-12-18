import asyncio
from types import SimpleNamespace

import pytest
from bson import ObjectId
from fastapi import HTTPException
from app.memory import context, planner, turn
from app.memory.personal import Personal
from app.memory.digest import profile, revise
from app.memory.routes import Change, update
from app.llm.types import Message, Role


def test_owner_control_and_stale_jobs(real_mongo_db):
    run, db = real_mongo_db.run, real_mongo_db.db
    store = Personal(db, "a", "owner")
    first = run(update(Change(version=0, action="summary", content="Use tables"), store))
    assert first["summary"] == "Use tables" and "items" not in first
    assert not run(store.active())
    assert not run(Personal(db, "b", "owner").read())["items"]
    assert not run(Personal(db, "a", "admin").read())["items"]
    run(store.change(1, "enable"))
    run(store.change(2, "summary", content="Use short tables"))
    stale = run(store.active())
    assert profile(stale) == ["Use short tables"]
    run(store.change(3, "disable"))
    run(store.change(4, "enable"))
    with pytest.raises(HTTPException) as error:
        run(store.commit(stale))
    assert error.value.status_code == 409
    run(store.change(5, "clear"))
    assert not run(store.read())["items"]


def test_private_turn_to_fresh_chat_and_revocation(real_mongo_db, monkeypatch):
    run, db = real_mongo_db.run, real_mongo_db.db
    monkeypatch.setattr(context, "get_db", lambda: db)
    monkeypatch.setattr(context, "get_product_extension", lambda: SimpleNamespace(memory_provider=None))
    store = Personal(db, "a", "u")
    run(store.change(0, "enable"))
    claims = SimpleNamespace(tenant_id="a", user_id="u", profile_version="p", model_instance_id="m")
    request = SimpleNamespace(sessionId="kernel", knowledgeQaEnabled=False)
    history = [Message(role=Role.USER, content="New request")]
    old, new = ObjectId(), ObjectId()
    for sid in (old, new):
        run(db.chat_sessions.insert_one({"_id": sid, "main_id": "a", "user_id": "u"}))
    binding = dict(vars(claims), current=True, kernel_session_id="kernel", conversation_id=str(new),
                   active_turn={"status": "running", "turn_metadata": {"initiator_user_id": "u"}})
    run(db.agent_kernel_bindings.insert_one(binding))
    run(db.chat_messages.insert_one(dict(main_id="a", user_id="u", session_id=new, role="user",
                                          content="Prepare a budget", seq=1)))

    async def extract(*args, **kwargs):
        return {"facts": [{"action": "add", "kind": "preference", "quote": "Always show budget totals first",
                           "headline": "Show budget totals first", "core": True}]}

    monkeypatch.setattr(planner, "extract", extract)
    monkeypatch.setattr(turn, "get_db", lambda: db)
    monkeypatch.setattr(turn, "get_product_extension", lambda: SimpleNamespace(memory_provider=None))
    older = dict(binding, conversation_id=str(old), _id=ObjectId(), kernel_session_id="previous",
                 active_turn=dict(binding["active_turn"], message_id="event"))
    run(db.agent_kernel_bindings.insert_one(older))
    run(turn.prepare(older, "u", "Always show budget totals first", "event"))
    assert "budget totals" not in str(run(db.agent_kernel_bindings.find_one({"_id": older["_id"]})))

    def prompt():
        return run(context.with_reference(request, claims, history))

    assert "budget totals" in prompt()[1].content and len(history) == 1
    request.knowledgeQaEnabled = True
    assert prompt() == history
    request.knowledgeQaEnabled = False
    run(store.change(2, "disable"))
    assert prompt() == history
    run(store.change(3, "enable"))
    run(db.chat_sessions.update_one({"_id": new}, {"$set": {"share_token_hash": "link"}}))
    assert prompt() == history
    run(db.chat_sessions.update_one({"_id": new}, {"$unset": {"share_token_hash": ""}}))
    run(db.session_participants.insert_one({"main_id": "a", "conversation_id": str(new)}))
    assert prompt() == history


def test_edit_removes_underlying_evidence():
    old = [{"headline": "Original", "content": "Old details", "episode": "Private history"}]
    assert revise(old, "Original") == old
    assert "Private history" not in str(revise(old, "New"))


def test_authenticated_api_and_gateway_matrix(real_mongo_db, monkeypatch):
    from fastapi import FastAPI, HTTPException
    from httpx import ASGITransport, AsyncClient
    from app.memory import routes
    from app.dsh_runtime.model_gateway.service import ModelGatewayService, ModelGatewayRequest

    db = real_mongo_db.db
    app = FastAPI()
    app.include_router(routes.router, prefix="/api")

    async def auth(token):
        if token not in ("Bearer alice", "Bearer bob"):
            raise HTTPException(401)
        return {"main_id": "org", "user": {"_id": token.split()[1]}}

    class External:
        enabled = False

        async def status(self, *args):
            return self.enabled

        async def resolve(self, *args):
            return ["external example"] if self.enabled else []

    provider = External()
    for module in (context, routes):
        monkeypatch.setattr(module, "get_db", lambda: db)
    monkeypatch.setattr(context, "get_product_extension", lambda: SimpleNamespace(memory_provider=provider))
    monkeypatch.setattr(routes, "resolve_session_user", auth)
    seen = []

    async def invoke(messages, **kwargs):
        seen.append(str(messages))
        return SimpleNamespace(content="ok", usage={})

    async def factory(*args):
        return SimpleNamespace(ainvoke=invoke)

    async def check():
        gateway = ModelGatewayService(factory)
        claims = SimpleNamespace(tenant_id="org", user_id="alice", profile_version="p", model_instance_id="m")
        req = ModelGatewayRequest(profileVersion="p", modelInstanceId="m", provider="askai-model-gateway",
                                  model="demo", sessionId="k", messages=[{"role": "user", "content": "write"}])
        sid = ObjectId()
        await db.chat_sessions.insert_one({"_id": sid, "main_id": "org", "user_id": "alice"})
        await db.chat_messages.insert_one(dict(session_id=sid, main_id="org", user_id="alice", role="user",
                                                content="write", seq=1))
        await db.agent_kernel_bindings.insert_one(dict(vars(claims), current=True, kernel_session_id="k",
            conversation_id=str(sid), active_turn={"status": "running", "memory": {"external": ["ref"]}, "turn_metadata": {"initiator_user_id": "alice"}}))
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            path = "/api/memory"
            assert (await client.get(path)).status_code == 401
            client.headers["Authorization"] = "Bearer alice"
            forged = dict(version=0, action="summary", content="private example", user_id="bob")
            assert (await client.post(path, json=forged)).status_code == 422
            forged.pop("user_id")
            assert (await client.post(path, json=forged)).status_code == 200
            for version, personal in enumerate([True, False], 1):
                response = await client.post(path, json=dict(version=version, action="enable" if personal else "disable"))
                assert response.status_code == 200
                for enterprise in [True, False]:
                    provider.enabled = enterprise
                    await gateway.generate(req, claims)
                    assert ("private example" in seen[-1]) == personal
                    assert ("external example" in seen[-1]) == enterprise
                    assert len(req.messages) == 1
            client.headers["Authorization"] = "Bearer bob"
            assert not (await client.get(path)).json()["summary"]

    real_mongo_db.run(check())


def test_consolidation_preserves_sources_and_manual_corrections(real_mongo_db, monkeypatch):
    from app.memory import organize
    run, db = real_mongo_db.run, real_mongo_db.db
    store = Personal(db, "a", "u")
    sid = ObjectId()
    run(db.chat_sessions.insert_one({"_id": sid, "main_id": "a", "user_id": "u"}))
    state = run(store.change(0, "enable"))
    state["items"] = [{"source": "automatic", "id": str(i), "content": "Fact " + str(i), "core": False}
                      for i in range(8)] + [{"source": "manual", "id": "x", "content": "Manual"}]
    run(store.commit(state))

    async def extract(*args, **kwargs):
        return {"groups": [{"members": [0, 1], "headline": "Grouped facts"}]}

    monkeypatch.setattr(organize, "extract", extract)
    run(organize.organize(store, 2, {"tenant_id": "a", "conversation_id": str(sid)}))
    after = run(store.read())
    assert len(after["items"]) == 8 and profile(after) == ["Manual"]
    assert len(after["items"][-1]["sources"]) == 2
    run(store.change(3, "summary", content="Manual\nCorrected facts"))
    assert "Fact 0" not in str(run(store.read()))


def test_usage_keeps_counts_but_drops_private_payload(monkeypatch):
    from app.llm.instrumented_client import InstrumentedLLMClient
    from app.llm.types import EphemeralMessage, LLMResponse
    from app.infrastructure.runtime_services import token_usage_dispatcher
    records = []
    async def capture(row):
        records.append(row)
        return True
    monkeypatch.setattr(token_usage_dispatcher, "submit", capture)
    inner = SimpleNamespace(consume_invocation_record=lambda: {"usage": {"total_tokens": 42}})
    for stage, kind in [("memory", Message), ("dsh_agent_turn", EphemeralMessage)]:
        client = InstrumentedLLMClient(inner, model_name="demo", model_id="m", stage=stage)
        asyncio.run(client._submit_record(method="ainvoke", messages=[kind(role=Role.USER, content="private fact")],
                              kwargs={}, started_at=1, finished_at=2, status="completed",
                              response=LLMResponse(message=Message(role=Role.ASSISTANT, content="private answer")),
                              error_text="", structured_output=None, output_spec={}))
    assert len(records) == 2
    for record in records:
        assert record.total_tokens == 42 and not record.prompt
        assert not record.request_payload and not record.response_payload
