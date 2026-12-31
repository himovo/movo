import asyncio
import shutil
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI

from app.api.endpoints import steering as endpoint
from app.dsh_runtime import DshAgentKernelGateway, DshHostConfig, DshRuntimeHostManager, HttpKernelHostTransport
from app.dsh_runtime.contracts import CreateRuntimeRequest, CreateSessionRequest, SessionSpec
from app.dsh_runtime.profile.continuation import continuation_text
from app.dsh_runtime.steering import service, access
from app.dsh_runtime.steering.projection import archive
from app.dsh_runtime.steering.contracts import run_metadata
from app.dsh_runtime.conversation.participants_repository import SessionParticipantsRepository
from app.memory.evidence import history


def test_turn_always_binds_steering_with_initial_attachments():
    context = {"images": [{"size": 8}], "documents": [{"size": 34}]}
    assert run_metadata("r", context) == {"run_id": "r", "generation": "r", "initial_bytes": 42}


def test_control_plane(real_mongo_db, monkeypatch, tmp_path):
    real_mongo_db.run(exercise(real_mongo_db.db, monkeypatch, tmp_path))


async def exercise(db, monkeypatch, tmp_path):
    tenant, user, session, run = 't', 'speaker', str(ObjectId()), 'run-001'
    assert run_metadata(run, {}) == {"run_id": run, "generation": run, "initial_bytes": 0}
    app = FastAPI()
    app.include_router(endpoint.router)
    url = f'/chat/messages/{run}/steering'
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        await db.chat_sessions.insert_one({'_id': ObjectId(session), 'main_id':tenant, 'user_id':'owner',
            'active_run':{'message_id':run,'initiator_user_id':user,'status':'running'}})
        members = SessionParticipantsRepository(db)
        await members.add(tenant_id=tenant,conversation_id=session,user_id=user)
        monkeypatch.setattr(endpoint,'get_db',lambda:db)
        monkeypatch.setattr(endpoint,'_identity',AsyncMock(return_value=(tenant,user,{})))
        monkeypatch.setattr(service,'assert_quota_available',AsyncMock())
        policy = SimpleNamespace(require=AsyncMock())
        root = Path(__file__).resolve().parents[2]
        manager = DshRuntimeHostManager(DshHostConfig(node_executable=Path(shutil.which('node')),
            host_entry=root/'dsh/runtime-host/src/host.mjs', storage_root=tmp_path/'db',log_path=tmp_path/'host.log'))
        transport = HttpKernelHostTransport(await manager.start(),timeout_seconds=90, startup_timeout_seconds=180)
        try:
            owner = DshAgentKernelGateway(transport)
            worker = DshAgentKernelGateway(transport)
            monkeypatch.setattr(endpoint,'runtime',SimpleNamespace(steering_gateway=worker,require_topic_admission=lambda:policy))
            runtime = await owner.create_runtime(CreateRuntimeRequest(tenant_id=tenant,profile_version='v1',
                isolation_key='tenant:t:profile:v1'))
            handle = await owner.create_session(CreateSessionRequest(runtime_id=runtime.runtime_id,session_spec=SessionSpec(
                conversation_id=session,tenant_id=tenant,user_id=user,profile_version='v1')))
            sid = handle.session_id
            binding = dict(binding_id="binding",tenant_id=tenant,user_id=user,conversation_id=session,kernel_session_id=sid,
                           runtime_id=runtime.runtime_id,model_instance_id=runtime.model_instance_id,profile_version='v1',
                           current=True,active_turn=dict(message_id=run,status='running'),execution_location='server')
            await db.agent_kernel_bindings.insert_one(binding)
            with pytest.raises(PermissionError):
                await access.target(db,tenant,'owner',session,run)
            with pytest.raises(access.Conflict):
                await access.target(db,tenant,user,session,'stale')
            with pytest.raises(LookupError):
                await access.target(db,'other',user,session,run)
            verify = await begin_runner(db, owner, binding, run, monkeypatch)
            assert (await client.get(url,params={'session_id':session})).json()['enabled']
            body = dict(session_id=session,run_id=run,generation=run,request_id='one',text='old content')
            first = await client.post(url,json=body)
            assert first.status_code == 202, first.text
            item = url+'/'+first.json()['steering_id']
            edited = dict(body,request_id='two',expected_revision=1,text='corrected content')
            assert (await client.patch(item,json=edited)).json()['revision']==2
            assert (await client.patch(item,json=dict(edited,request_id='stale'))).status_code==409
            extra = await client.post(url,json=dict(body,request_id='three'))
            withdrawn = await client.request('DELETE',url+'/'+extra.json()['steering_id'],
                                              json=dict(body,request_id='four',expected_revision=1))
            assert withdrawn.json()['phase']=='withdrawn'
            policy.require.side_effect=PermissionError('denied')
            assert (await client.post(url,json=dict(body,request_id='denied'))).status_code==403
            await db.session_participants.update_one({'user_id':user},{'$set':{'removed_at':datetime.utcnow()}})
            assert (await client.get(url,params={'session_id':session})).status_code==403
            rows = await verify()
            safe, accepted = archive(rows)
            assert [e['text'] for e in accepted]==['corrected content']
            assert 'old content' not in str(safe)
            assert [row['payload']['phase'] for row in safe][-1]=='incorporated'
            rows = [dict(role='assistant',content='answer',steerings=accepted),dict(role='user',content='question')]
            ref = await continuation_text(SimpleNamespace(recent_reference=AsyncMock(return_value=rows)),
                {**binding,'needs_history_reference':True},'next','new')
            assert ref.index('question') < ref.index('corrected content') < ref.index('answer')
            await db.chat_messages.update_one({"message_id":run}, {"$set":{"memory_admission":
                dict(branches={'personal':1},model=runtime.model_instance_id,status='completed')}})
            evidence = [e async for e in history(db,binding,0,2,epoch=1)]
            assert evidence[0]['user']=='question\ncorrected content'
        finally:
            await transport.close()
            await manager.stop()


def test_approval_identity_and_partial_outcome():
    async def exercise():
        binding = dict(tenant_id='t',conversation_id='c',kernel_session_id='k')
        approval = SimpleNamespace(**binding,action_id='a',status='pending',message_id='m',user_id='u')
        tools = SimpleNamespace(list_pending=AsyncMock(return_value=[approval]),decide=AsyncMock(
            return_value=SimpleNamespace(status='rejected')))
        app = SimpleNamespace(require_tools=lambda:tools)
        assert await service.resolve_approval(app,binding,'u','m','different')=='changed'
        tools.decide.assert_not_awaited()
        assert await service.resolve_approval(app,binding,'u','m','a')=='rejected'
        tools.decide.assert_awaited_once_with('a',decision='rejected',actor_id='u',tenant_id='t',
                                             subject_user_id='u',grant_scope='once')
        tools.decide.side_effect=ValueError('already approved')
        assert await service.resolve_approval(app,binding,'u','m','a')=='changed'
    asyncio.run(exercise())


async def begin_runner(db, owner, binding, run, monkeypatch):
    from app.dsh_runtime import turn_runner
    from app.dsh_runtime.bindings import KernelBindingRepository
    from app.dsh_runtime.conversation import ConversationRepository
    from app.dsh_runtime.events import KernelEventRepository
    from app.dsh_runtime.events.live_stream import LiveTurnStream
    from app.dsh_runtime.temporal_context import build_temporal_context

    common = dict(session_id=ObjectId(binding["conversation_id"]), main_id=binding["tenant_id"],
                  user_id=binding["user_id"], runtime_owner="dsh", created_at=datetime.utcnow())
    await db.chat_messages.insert_many([
        {**common, "seq": 1, "role": "user", "message_id": "question", "content": "question"},
        {**common, "seq": 2, "role": "assistant", "message_id": run, "content": ""},
    ])
    for name in ("prepare_memory", "finish_memory"):
        monkeypatch.setattr(turn_runner, name, AsyncMock())
    capture = AsyncMock(wraps=turn_runner.capture_usage)
    monkeypatch.setattr(turn_runner, "capture_usage", capture)
    bindings = KernelBindingRepository(db)
    finish = AsyncMock(wraps=bindings.finish_turn)
    monkeypatch.setattr(bindings, "finish_turn", finish)
    profiles = SimpleNamespace(get=AsyncMock(return_value=SimpleNamespace(tools=[], plugins=[], deferred_plugins=[])))
    stream = LiveTurnStream()
    runner = turn_runner.DshTurnRunner(gateway=owner, conversations=ConversationRepository(db),
        bindings=bindings, events=KernelEventRepository(db), profiles=profiles, kernel_version="test")
    sent = asyncio.Event()
    send = owner.send

    async def wrapped(request):
        result = await send(request)
        sent.set()
        return result

    submit = AsyncMock(side_effect=wrapped)
    monkeypatch.setattr(owner, "send", submit)
    task = asyncio.create_task(runner.run(binding=binding, message_id=run, text="[slow] test",
        request_id="first", temporal_context=build_temporal_context("UTC"), live_stream=stream))
    ready = asyncio.create_task(sent.wait())
    await asyncio.wait([ready, task], timeout=20, return_when=asyncio.FIRST_COMPLETED)
    assert sent.is_set(), task.result() if task.done() else "send timed out"

    async def verify():
        assert await asyncio.wait_for(task, 30) == "completed"
        submit.assert_awaited_once()
        capture.assert_awaited_once()
        finish.assert_awaited_once()
        assert await db.chat_messages.count_documents({}) == 2
        live = [e async for e in stream.events()]
        assert sum(row["type"] == "run.completed" for row in live) == 1
        assert await db.kernel_event_inbox.count_documents({"kernel_event.type": "turn.started"}) == 1
        assistant = await db.chat_messages.find_one({"message_id": run})
        assert [item["text"] for item in assistant["steerings"]] == ["corrected content"]
        assert "old content" not in str(assistant)
        return [event for event in live if event.get("item_kind") == "steering"]

    return verify
