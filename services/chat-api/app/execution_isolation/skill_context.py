"""Resolve a Runtime-reported Skill against the published execution profile."""

from __future__ import annotations

from typing import Any


def invoked_skill_source_id(profile: Any, skill_name: str) -> str:
    return _authorized_skill(profile, skill_name).source_id


def _authorized_skill(profile, skill_name):
    for skill in profile.skills:
        if skill.name == skill_name:
            return skill
    raise ValueError("Invoked Skill is absent from the authorized Runtime Profile")


def script_skill(environment: str | None, current: str) -> str:
    if environment is None:
        return current
    if environment == "default":
        return ""
    if isinstance(environment, str) and environment.startswith("skill:") and environment[6:].strip():
        return environment[6:]
    raise ValueError("Expected default or skill:<name> for the script environment")


def resolve_script_environment(tool, profile, arguments, current=""):
    """Resolve against the same immutable profile used to authorize the call."""
    from app.enterprise_capabilities.tools.errors import ToolPolicyDenied

    if getattr(tool, "capability_ref", "") != "data.run_script@v1":
        return {}
    strict = "environment" in tool.input_schema.get("required", ())
    value = arguments.get("environment")
    if strict and (not isinstance(value, str) or len(value) > 256):
        raise ToolPolicyDenied("Specify environment as default or skill:<name>")
    try:
        name = script_skill(value, current)
        if not name:
            return {"selected_skill_id": "", "_requested_environment": "default"} if value else {}
        skill = _authorized_skill(profile, name)
    except ValueError as exc:
        raise ToolPolicyDenied(str(exc)) from exc
    selection = {"selected_skill_id": skill.source_id}
    if strict:
        if not skill.bundle_digest:
            raise ToolPolicyDenied("Skill has no package. Use environment=default for ordinary code.")
        selection["_expected_bundle_digest"] = skill.bundle_digest
    if value is not None:
        selection["_requested_environment"] = value
    return selection
