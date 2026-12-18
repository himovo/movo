from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.dsh_runtime.conversation import ConversationRepository
from app.dsh_runtime import side_conversations as sides
from app.memory.learning import private


def test_private_side_fork_scope_and_cleanup(real_mongo_db, monkeypatch):
    db, run = real_mongo_db.db, real_mongo_db.run
    monkeypatch.setattr(sides, "get_db", lambda: db)
    repo = ConversationRepository(db)
    parent = str(run(repo.create(tenant_id="org", user_id="user", title="Parent"))["_id"])
    binding = dict(user_id="user", execution_location="server", preset_id="askai-enterprise",
                   model_instance_id="m", runtime_id="r", kernel_session_id="s", active_turn={"status": "running"})
    coordinator = AsyncMock()
    profiles = AsyncMock()
    profiles.publish_model_profile.return_value = SimpleNamespace(model_instance_id="m", profile_version="v")
    bindings = AsyncMock()
    bindings.current.return_value = binding
    service = sides.SideConversations(repo, bindings, coordinator, profiles)
    for tenant, user in [("other", "user"), ("org", "other")]:
        with pytest.raises(LookupError):
            run(service.fork(parent, tenant, user))
    bindings.current.assert_not_called()
    binding["execution_location"] = "desktop"
    with pytest.raises(ValueError):
        run(service.fork(parent, "org", "user"))
    binding["execution_location"] = "server"
    coordinator.create_binding.side_effect = RuntimeError("disconnected")
    with pytest.raises(RuntimeError):
        run(service.fork(parent, "org", "user"))
    assert not run(service.children(parent, "org", "user"))
    coordinator.create_binding.side_effect = None
    child = run(service.fork(parent, "org", "user"))
    assert run(service.children(parent, "org", "user")) == [child]
    assert not run(service.children(parent, "org", "other"))
    assert not run(private(db, "org", "user", child["id"]))
    coordinator.restore.assert_not_called()
    assert coordinator.create_binding.call_args.kwargs["side"]
    with pytest.raises(LookupError):
        run(service.fork(child["id"], "org", "user"))
    run(db.session_participants.insert_one({"conversation_id": parent, "main_id": "org"}))
    with pytest.raises(LookupError):
        run(service.fork(parent, "org", "user"))


def test_lost_session_fork_uses_only_pre_fork_text(real_mongo_db, monkeypatch):
    from app.dsh_runtime.errors import DshSessionMissingError, DshTransportError
    from app.dsh_runtime.profile.continuation import continuation_text

    db, run = real_mongo_db.db, real_mongo_db.run
    monkeypatch.setattr(sides, "get_db", lambda: db)
    repo = ConversationRepository(db)
    scope = dict(tenant_id="org", user_id="user")
    parent = str(run(repo.create(**scope, title="Parent"))["_id"])

    def append(session, text):
        run(repo.append_message(**scope, conversation_id=session, role="user", content=text, message_id=text))

    append(parent, "PARENT_BEFORE_491")
    coordinator, bindings, profiles = AsyncMock(), AsyncMock(), AsyncMock()
    bindings.current.return_value = dict(**scope, execution_location="server", preset_id="askai-enterprise",
                                         model_instance_id="m", runtime_id="r", kernel_session_id="missing")
    profiles.publish_model_profile.return_value = SimpleNamespace(model_instance_id="m", profile_version="v")
    service = sides.SideConversations(repo, bindings, coordinator, profiles)
    coordinator.restore.side_effect = DshTransportError("timeout")
    with pytest.raises(DshTransportError):
        run(service.fork(parent, "org", "user"))
    coordinator.create_binding.assert_not_called()
    coordinator.restore.side_effect = DshSessionMissingError("missing")
    child = run(service.fork(parent, "org", "user"))
    coordinator.create_binding.assert_not_called()
    profiles.publish_model_profile.assert_not_called()
    saved = run(repo.owned(child["id"], **scope))
    binding = dict(**scope, conversation_id=child["id"], **sides.deferred_side_options(saved))
    assert binding["side"] and binding["needs_history_reference"]
    append(parent, "PARENT_AFTER_491")
    append(child["id"], "question")
    prompt = run(continuation_text(repo, binding, "question", "question"))
    assert "PARENT_BEFORE_491" in prompt and "PARENT_AFTER_491" not in prompt
    assert prompt.count("question") == 1
    run(db.session_participants.insert_one({"main_id": "org", "conversation_id": parent}))
    assert "PARENT_BEFORE_491" not in run(continuation_text(repo, binding, "question", "question"))

    assert not sides.deferred_side_options({})


def test_side_checks_configured_storage_only(tmp_path, monkeypatch):
    import asyncio
    from app.core import config
    from app.dsh_runtime.runtime_coordinator import RuntimeCoordinator
    from app.dsh_runtime.profile.attachment_transfer import SeedAttachmentTransfer

    transfer = SeedAttachmentTransfer(tmp_path)
    coordinator = RuntimeCoordinator(AsyncMock(), AsyncMock(), transfer)
    binding = dict(tenant_id="org", profile_version="v", kernel_session_id="s")
    settings = SimpleNamespace(DSH_RUNTIME_STORAGE_ROOT="")
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    assert not asyncio.run(coordinator.missing_side_journal(binding))
    settings.DSH_RUNTIME_STORAGE_ROOT = str(tmp_path)
    assert asyncio.run(coordinator.missing_side_journal(binding))
    journal = transfer.storage.successor(coordinator.isolation_key("org", "v")) / "_no-cwd/s/session.v4.jsonl"
    journal.parent.mkdir(parents=True)
    journal.touch()
    assert not asyncio.run(coordinator.missing_side_journal(binding))
