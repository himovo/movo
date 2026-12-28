"""Exercise the same personal Skill from MongoDB through admission and DSH."""

from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.api.endpoints import dsh_chat
from app.dsh_runtime import turn_admission
from app.dsh_runtime.chat_service import DshChatService
from app.dsh_runtime.profile import InMemoryRuntimeProfileStore
from app.dsh_runtime.profile.compiler import ModelProfileCompiler
from app.dsh_runtime.profile.service import RuntimeProfilePublisher
from app.dsh_runtime.profile.skills import MongoSkillCatalog, SkillProfileCompiler
from app.dsh_runtime.profile.synchronizer import ConversationProfileSynchronizer
from app.services import org_skill_adapter, skills

from . import harness
from .scenarios import SKILL_SCENARIO


def test_repair_and_invoke_personal_skill(real_mongo_db, monkeypatch, tmp_path):
    db = real_mongo_db.db
    tenant, user = "tenant-regression", "user-regression"
    for module in (skills, org_skill_adapter):
        monkeypatch.setattr(module, "get_db", lambda: db)
    monkeypatch.setattr(turn_admission, "record_position_policy_event", AsyncMock())
    monkeypatch.setattr(dsh_chat, "_identity", AsyncMock(return_value=(tenant, user, {})))
    monkeypatch.setattr(dsh_chat, "assert_quota_available", AsyncMock())
    model = AsyncMock()
    model.resolve.return_value = (
        dict(_id="m", main_id=tenant, provider_id="p", model_name="model", status="active", capabilities=["chat"]),
        dict(_id="p", name="provider", provider_type="openai_compatible", status="active"),
    )
    profiles = RuntimeProfilePublisher(
        ModelProfileCompiler(model, skill_compiler=SkillProfileCompiler(MongoSkillCatalog())),
        InMemoryRuntimeProfileStore(),
    )
    coordinator, conversations = AsyncMock(), AsyncMock()
    chat = DshChatService(
        coordinator=coordinator, conversations=conversations, profiles=profiles, gateway=AsyncMock(),
        bindings=AsyncMock(), events=AsyncMock(), kernel_version="test", topic_admission=AsyncMock(),
    )
    monkeypatch.setattr(dsh_chat.dsh_runtime_application, "chat", chat)

    async def run():
        service = skills.user_skill_service
        scope = dict(tenant_id=tenant, user_id=user, model_instance_id="m")
        previous = await profiles.publish_model_profile(**scope, actor_id=user, conversation=True, activate=False)
        item = await service.create_skill(user, dict(
            main_id=tenant, name="Personal regression", enabled=True, skill_type="composite_task",
            skill_markdown="Incomplete workflow",
        ))
        selected = item["id"]
        request = dsh_chat.ChatRequest(messages=[dict(role="user", content="test")],
                                       output_spec={"selected_skill_id": selected})
        with pytest.raises(HTTPException) as error:
            await dsh_chat.chat_completions(request, authorization=None, x_user_message_id=None)
        assert error.value.status_code == 400
        assert error.value.detail["code"] == "skill_no_steps"
        conversations.create.assert_not_awaited()
        coordinator.create_binding.assert_not_awaited()

        await service.set_skill_enabled(user, selected, False, main_id=tenant)
        with pytest.raises(HTTPException) as disabled:
            await dsh_chat.chat_completions(request, authorization=None, x_user_message_id=None)
        assert disabled.value.detail["code"] == "skill_unavailable"
        conversations.create.assert_not_awaited()
        await service.set_skill_enabled(user, selected, True, main_id=tenant)
        await service.update_skill(user, selected, {
            "skill_type": "execution", "skill_markdown": harness.regression_skill().content,
        }, main_id=tenant)
        admitted = await turn_admission.admit_skill_selection(tenant_id=tenant, user_id=user, selected_skill_id=selected)
        assert admitted.selected_skill_id == selected
        coordinator.rotate_binding.return_value = {"profile_version": "updated"}
        result = await ConversationProfileSynchronizer(profiles, coordinator).synchronize(
            {"profile_version": previous.profile_version, "model_instance_id": "m", "conversation_id": "existing"},
            **scope, selected_skill_id=selected,
        )
        assert result.changed
        coordinator.rotate_binding.assert_awaited_once()
        updated = await profiles.get(result.profile_version)
        assert [skill.source_id for skill in updated.skills] == [selected]
        monkeypatch.setattr(harness, "regression_skill", lambda: updated.skills[0])
        runtime = harness.ConversationHarness(tmp_path)
        try:
            await runtime.start()
            session = await runtime.create_session("personal-skill")
            events = await runtime.turn(session, "invoke", f"REGRESSION_SCENARIO:{SKILL_SCENARIO.id}",
                                        selected_skill_id=selected)
            assert "SCENARIO_OK:dynamic_skill" in harness.event_text(events)
            assert sum(event.type == "skill.selected" for event in events) == 1
            assert len(harness.DeterministicBridge.tool_calls) == 1
        finally:
            await runtime.stop()

    real_mongo_db.run(run())
