from types import SimpleNamespace

import pytest

from app.execution_isolation.skill_context import invoked_skill_source_id


def test_runtime_skill_name_maps_only_to_published_source_id():
    profile = SimpleNamespace(skills=(SimpleNamespace(name="ppt-master", source_id="skill-1"),))
    assert invoked_skill_source_id(profile, "ppt-master") == "skill-1"
    with pytest.raises(ValueError, match="absent from the authorized"):
        invoked_skill_source_id(profile, "other-skill")


def test_explicit_environment_overrides_tracker_and_scopes_grants():
    from app.execution_isolation.skill_context import script_skill
    from app.enterprise_capabilities.tools.approval_scope import approval_scope

    assert script_skill(None, "a") == "a"
    assert script_skill("default", "a") == ""
    assert script_skill("skill:b", "a") == "b"
    for value in ("skill:", "", "docker:latest"):
        with pytest.raises(ValueError):
            script_skill(value, "a")
    tool = SimpleNamespace(name="run_script", approval_argument="", version="1", display_name="Script")
    assert len({approval_scope(tool, {"environment": value}).key
                for value in ("default", "skill:a", "skill:b")}) == 3
