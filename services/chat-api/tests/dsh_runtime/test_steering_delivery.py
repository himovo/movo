import asyncio
from types import SimpleNamespace

from app.dsh_runtime.events.authoritative_delivery import AuthoritativeDeliveryGuard
from app.dsh_runtime.output_replacements import replaced_actions
from app.dsh_runtime.presented_output_selection import delivery_paths
from app.dsh_runtime.projected_documents import projected_documents


def item(kind, key, **payload):
    return dict(type="item.completed", item_kind=kind, item_id=key, payload=payload)


def test_superseded_output_excluded_also_from_directory_and_structured_files(tmp_path):
    first, second = tmp_path / "old.pdf", tmp_path / "new.docx"
    for path in (first, second):
        path.write_text("file")
    events = [dict(source={"native_event_type": "deliverables/presented"},
                   payload={"callId": key, "files": [{"path": path.name}]})
              for key, path in (("a", first), ("b", second))]
    base = item("tool", "a", callId="a", artifacts=[{"object_path": "old"}])
    history = [base, item("steering", "s", phase="incorporated", replaces=["a", "b"]),
               item("tool", "b", callId="b", artifacts=[{"object_path": "new"}])]
    replaced = replaced_actions(history)
    assert replaced == {"a"}
    assert delivery_paths(events, tmp_path, "c", replaced, [first, second]) == ([second], True)
    assert delivery_paths(events[:1], tmp_path, "c", replaced, [first]) == ([], False)
    assert [doc["object_path"] for doc in projected_documents(history, [])] == ["new"]
    assert first.read_text() == "file"


def test_authority_changes_only_on_explicit_incorporated_replacement():
    class Store:
        async def get(self, action_id, **scope):
            return {"content": "verified"}

    async def exercise():
        guard = AuthoritativeDeliveryGuard(store=Store(), tenant_id="t", user_id="u", message_id="m",
                                          tool_presentations={"write": {"delivery_mode": "authoritative_markdown"}})
        await guard.restore([item("tool", "a", name="write", callId="a", ok=True)])
        final = item("final_answer", "out", text="updated")
        event = SimpleNamespace(type="agent.message.completed")
        for phase, ids in (("withdrawn", ["a"]), ("incorporated", ["b"]), ("incorporated", [])):
            await guard.apply(SimpleNamespace(type="user.steering"), item("steering","s",phase=phase,replaces=ids))
            assert (await guard.apply(event, final))["payload"]["text"] == "verified"
        await guard.apply(SimpleNamespace(type="user.steering"), item("steering","s",phase="incorporated",replaces=["a"]))
        assert await guard.apply(event, final) == final

    asyncio.run(exercise())


def test_authoritative_reuse_is_scoped_to_the_latest_incorporated_version(real_mongo_db, monkeypatch):
    from app.enterprise_capabilities.delivery import repository, record_accepted_delivery, reuse_accepted_delivery

    async def scenario():
        monkeypatch.setattr(repository, 'get_db', lambda: real_mongo_db.db)
        store = repository.AuthoritativeDeliveryRepository()
        scope = dict(tenant_id='tenant', user_id='user', message_id='run', tool_name='write')
        await record_accepted_delivery(store, action_id='a', result={'markdown':'initial'}, **scope)
        assert await reuse_accepted_delivery(store, action_id='b', steering_version='h1', **scope) is None
        await record_accepted_delivery(store, action_id='b', steering_version='h1', result={'markdown':'revised'}, **scope)
        reused = await reuse_accepted_delivery(store, action_id='c', steering_version='h1', **scope)
        assert reused['markdown'] == 'revised'
        assert await reuse_accepted_delivery(store, action_id='d', steering_version='h2', **scope) is None
        assert (await store.find_accepted(**scope))['content'] == 'initial'
    real_mongo_db.run(scenario())
