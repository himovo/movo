from types import SimpleNamespace as Obj

import pytest

from app.enterprise_capabilities.tools.errors import ToolPolicyDenied
from app.execution_isolation.environment_receipt import environment_receipt
from app.execution_isolation.skill_context import resolve_script_environment


@pytest.mark.parametrize("args", [{}, {"environment": None}, {"environment": "skill:"}, {"environment": "last"}])
def test_new_contract_rejects_implicit_selection(args):
    tool = Obj(capability_ref="data.run_script@v1", input_schema={"required": ["environment"]})
    with pytest.raises(ToolPolicyDenied):
        resolve_script_environment(tool, None, args)
    tool.input_schema = {}
    assert resolve_script_environment(tool, None, {}) == {}


def test_skill_selection_is_per_call_and_authorized():
    profile = Obj(skills=[Obj(name="slides", source_id="s1", bundle_digest="hash")])
    tool = Obj(capability_ref="data.run_script@v1", input_schema={})

    def resolve(args):
        return resolve_script_environment(tool, profile, args, "slides")

    assert resolve({}) == {"selected_skill_id": "s1"}
    tool.input_schema = {"required": ["environment"]}
    assert resolve({"environment": "default"}) == {"selected_skill_id": "", "_requested_environment": "default"}
    assert resolve({"environment": "skill:slides"}) == {
        "selected_skill_id": "s1", "_requested_environment": "skill:slides", "_expected_bundle_digest": "hash"}
    with pytest.raises(ToolPolicyDenied):
        resolve({"environment": "skill:other"})
    profile.skills[0].bundle_digest = ""
    with pytest.raises(ToolPolicyDenied):
        resolve({"environment": "skill:slides"})


def test_receipt_requires_matching_bundle_and_excludes_internal_fields():
    completed = Obj(environment_receipt=dict(digest="x", transition="switched", secret="internal"))
    assert environment_receipt(completed, "x", "skill:slides") == {
        "actual": "skill:slides", "requested": "skill:slides", "transition": "switched"}
    with pytest.raises(RuntimeError):
        environment_receipt(completed, "", "default")
    assert environment_receipt(Obj(), "", "default") is None
