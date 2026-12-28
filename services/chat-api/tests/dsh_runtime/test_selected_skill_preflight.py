import asyncio
from unittest.mock import AsyncMock

import pytest

from app.dsh_runtime.profile.compiler import ModelProfileCompiler
from app.dsh_runtime.profile.selected_plugin_scope import selected_plugin_scope
from app.dsh_runtime.profile.service import RuntimeProfilePublisher
from app.dsh_runtime.profile.skills import SkillProfileCompiler
from app.dsh_runtime.profile.skills.selection import SelectedSkillError
from app.dsh_runtime.profile.synchronizer import ConversationProfileSynchronizer


def publisher(rows):
    catalog = AsyncMock()
    catalog.list_enabled.return_value = rows
    model = AsyncMock()
    model.resolve.return_value = (
        dict(_id="m", main_id="t", provider_id="p", model_name="model", status="active", capabilities=["chat"]),
        dict(_id="p", name="provider", provider_type="openai_compatible", status="active"),
    )
    store = AsyncMock()
    return RuntimeProfilePublisher(ModelProfileCompiler(model, skill_compiler=SkillProfileCompiler(catalog)), store), store


@pytest.mark.parametrize("row,code", [
    ({}, "skill_no_instructions"),
    ({"skill_type": "composite_task"}, "skill_no_steps"),
    ({"skill_contract": {"structure": {"workflow_nodes": [{"id": "step", "type": "call_tool"}]}}}, "skill_missing_tool"),
    (None, "skill_unavailable"),
])
def test_selected_skill_must_compile_before_publish_or_rotation(row, code):
    async def run():
        rows = [dict(id="valid", name="Valid", description=" ", skill_markdown="Write a report")]
        if row is not None:
            rows.append(dict(id="broken", name="Private name", **row))
        profiles, store = publisher(rows)
        scope = dict(tenant_id="t", user_id="u", model_instance_id="m")
        selection = await selected_plugin_scope("t", "u", "broken")
        with pytest.raises(SelectedSkillError) as failure:
            await profiles.publish_model_profile(**scope, actor_id="u", conversation=True, **selection)
        assert failure.value.code == code
        assert "Private name" not in str(failure.value)
        coordinator = AsyncMock()
        with pytest.raises(SelectedSkillError) as failure:
            await ConversationProfileSynchronizer(profiles, coordinator).synchronize(
                {"profile_version": "old", "model_instance_id": "m"}, **scope, selected_skill_id="broken",
            )
        assert failure.value.code == code
        store.publish.assert_not_awaited()
        coordinator.rotate_binding.assert_not_awaited()
        ordinary = await profiles.compile_model_profile(**scope)
        selected = await profiles.compile_model_profile(**scope, required_skill_id="valid")
        assert selected.profile_version == ordinary.profile_version
        assert [s.source_id for s in selected.skills] == ["valid"]
    asyncio.run(run())
