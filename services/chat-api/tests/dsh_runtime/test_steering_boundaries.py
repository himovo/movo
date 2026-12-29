from types import SimpleNamespace
from unittest.mock import AsyncMock
from pathlib import Path

import pytest

from app.dsh_runtime import personal_inputs
from app.dsh_runtime.steering import resources, tool_scope, revalidate
from app.dsh_runtime.steering.contracts import Command
from app.dsh_runtime.steering.projection import archive, private_drafts, snapshot_rows
from app.dsh_runtime.steering.recovery import classify
from app.execution_isolation.personal_space import personal_space_key


def test_server_plans_reference_then_stages_exact_version(real_mongo_db, tmp_path, monkeypatch):
    db = real_mongo_db.db
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setattr(personal_inputs, "container_backend_enabled", lambda: True)
    reads = []

    class Storage:
        def read_bytes(self, key):
            reads.append(key)
            return b"document"

    monkeypatch.setattr(personal_inputs, "AliyunOSSUploader", Storage)
    binding = dict(tenant_id="t", user_id="u", execution_location="server", conversation_id="c",
                   kernel_session_id="s", current=True, active_turn={"status":"running", "message_id":"run"})

    async def exercise():
        await db.agent_kernel_bindings.insert_one(binding)
        await db.chat_uploads.insert_one(dict(_id="u/k", filename="report.docx", user_id="u", main_id="t", size=8))
        command = Command(run_id="run", session_id="c", generation="run", request_id="req",
                          documents=[dict(filename="report.docx", object_path="u/k", size=1)])
        planned = await resources.prepare_files(db, command, binding, "u", None)
        item = planned["files"][0]
        assert "data" not in item and item["size"] == 8 and not reads
        command.expected_revision = 1
        new = await resources.prepare_files(db, command, binding, "u", planned["planned_id"])
        assert item["local_path"] != new["files"][0]["local_path"] and not reads
        claim = revalidate.Claim(session_id="s", run_id="run", steering_id=planned["planned_id"], revision=2,
            uploads=[{k:item[k] for k in ("filename", "size", "content_type", "object_path")}])
        granted = await tool_scope.grant(db, claim, "t", "u", binding)
        row = await db.agent_kernel_bindings.find_one({})
        doc = row["active_turn"]["steering_resources"][granted["resource_handle"]]["documents"][0]
        assert doc["local_path"] == new["files"][0]["local_path"]
        root = tmp_path / "personal" / personal_space_key("t", "u")
        path = root / Path(doc["local_path"]).relative_to("/job/home")
        assert reads == ["u/k"] and path.read_bytes() == b"document"
        assert path.stat().st_mode & 4 and path.parent.stat().st_mode & 1
        assert not (root / Path(item["local_path"]).relative_to("/job/home")).exists()
        with pytest.raises(ValueError, match="Upload size changed"):
            await personal_inputs.stage_personal_inputs(
                binding, "run", [item, {**item, "size": 7}], subpath=f"steering/{planned['planned_id']}_v3",
            )
        denied = AsyncMock(side_effect=PermissionError("access revoked"))
        claim.revision = 3
        with pytest.raises(PermissionError, match="access revoked"):
            await tool_scope.grant(db, claim, "t", "u", binding, recheck=denied)
        denied.assert_awaited_once()
        assert list(path.parent.parent.iterdir()) == [path.parent]
        with pytest.raises(ValueError):
            personal_inputs.input_directory("c", "run", "../escape")

    real_mongo_db.run(exercise())


def test_desktop_private_draft_survives_incremental_flush_and_clears_on_withdrawal():
    def row(phase, revision, text):
        return dict(item_kind="steering",payload=dict(run_id="r",steering_id="s",phase=phase,
            revision=revision,text=text,attachments=[{"filename":"f","local_path":"secret"}]))
    rows = [row("queued",1,"old"),row("queued",2,"updated")]
    history, accepted = archive(rows)
    assert not accepted and "updated" not in str(history)
    private = snapshot_rows(history, True, private_drafts(rows))
    assert "old" not in str(private) and "secret" not in str(private)
    assert private[-1]["payload"]["text"] == "updated"
    assert history[-1]["payload"]["run_id"] == "r"
    assert not private_drafts([*private,row("withdrawn",3,"")])
    for phase in ("failed","discarded"):
        final = [*private,row(phase,2,"updated")]
        assert private_drafts(final)[0]["text"] == "updated"
        assert "updated" not in str(snapshot_rows(final))


def test_recovery_holds_unclassified_tail_before_first_guidance(monkeypatch):
    import asyncio
    answer = SimpleNamespace(type="agent.message.completed",payload={"message":{"content":[{"type":"text","text":"A"}]}})
    status = SimpleNamespace(type="session.status.changed")
    step = SimpleNamespace(type="agent.step.started")
    guide = SimpleNamespace(type="user.steering")
    async def exercise():
        guard = AsyncMock()
        monkeypatch.setenv("MOVO_DSH_STEERING","0")
        assert await classify([answer],[],guard) == [(answer,None)]
        monkeypatch.setenv("MOVO_DSH_STEERING","1")
        assert await classify([answer,status],[],guard) == []
        result = await classify([answer,status,guide,step],[],guard)
        assert result == [(answer,"commentary"),(status,None),(guide,None),(step,None)]
    asyncio.run(exercise())


def test_private_server_snapshot_only_returns_latest_draft_to_author(real_mongo_db):
    from app.dsh_runtime.events.repository import KernelEventRepository
    from app.dsh_runtime.steering.projection import initiator

    db = real_mongo_db.db
    repo = KernelEventRepository(db)
    author = {"user_id": "author"}
    binding = {"active_turn": {"turn_metadata": {"initiator_user_id": "author"}}}

    async def read(user):
        return await repo.list_for_message(
            "run", tenant_id="tenant", user_id=user, initiator=initiator(author, user, binding),
        )

    async def exercise():
        for revision, text in enumerate(("obsolete", "pending"), 1):
            await db.kernel_event_projections.insert_one({
                "tenant_id": "tenant", "message_id": "run", "stream_seq": revision, "item_kind": "steering",
                "payload": dict(phase="queued", run_id="run", revision=revision, steering_id="id", text=text),
            })
        private = await read("author")
        assert "obsolete" not in str(private) and private[-1]["payload"]["text"] == "pending"
        public = await read("member")
        assert "pending" not in str(public) and public[-1]["payload"]["run_id"] == "run"
        binding["active_turn"]["turn_metadata"]["initiator_user_id"] = "other"
        assert "pending" not in str(await read("author"))

    real_mongo_db.run(exercise())
