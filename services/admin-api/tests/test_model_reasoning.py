import pytest
from fastapi import HTTPException

from app.services.model_reasoning import ReasoningChoice, catalog, reasoning_config


@pytest.mark.parametrize("model,preset,level,expected", [
    ("deepseek-v4-flash", "DeepSeek V4", "low", {"reasoning_effort": "low"}),
    ("deepseek-v4-pro", "DeepSeek V4", "off", {"thinking": {"type": "disabled"}}),
    ("qwen3.8-flash", "Qwen3.8 Flash / Max", "off", {"enable_thinking": False}),
    ("qwen3.8-flash", "Qwen3.8 Flash / Max", "medium", {"reasoning_effort": "medium"}),
    ("ep-custom", "Doubao Seed 2.0 Pro", "off", {"reasoning_effort": "minimal"}),
    ("glm-5.3-flash", "GLM-5.3 / 5.4", "low", {"reasoning_effort": "low"}),
])
def test_translation(model, preset, level, expected):
    choice = ReasoningChoice(preset=preset, level=level)
    assert reasoning_config(choice, model, {}, ["chat"])["body"] == expected


def test_constraints():
    assert reasoning_config(None, "custom", {}, ["chat"]) is None
    for preset, level, model, provider, caps in [
        ("GLM-5.3 / 5.4", "off", "glm-5.3-flash", {}, ["chat"]),
        ("thinking.type", "off", "glm-5.3-flash", {}, ["chat"]),
        ("DeepSeek V4", "medium", "deepseek-v4-pro", {}, ["chat"]),
        ("reasoning_effort", "low", "custom", {}, ["embedding"]),
        ("reasoning_effort", "low", "custom", {"provider_type": "azure_openai"}, ["chat"]),
        ("unknown", "low", "custom", {}, ["chat"]),
    ]:
        with pytest.raises(HTTPException):
            reasoning_config(ReasoningChoice(preset=preset, level=level), model, provider, caps)
    for item in catalog():
        for level in item["levels"]:
            choice = ReasoningChoice(preset=item["preset"], level=level)
            assert len(reasoning_config(choice, "alias", {}, ["text"])["body"]) == 1


def test_user_choices_are_opt_in_and_keep_provider_default():
    preset = "GLM-5.3 / 5.4"
    choice = ReasoningChoice(preset=preset, level="high")
    assert "choices" not in reasoning_config(choice, "glm-5.3", {}, ["chat"])
    choice = ReasoningChoice(preset=preset, level="", allowOverride=True)
    policy = reasoning_config(choice, "glm-5.3", {}, ["chat"])
    assert policy["body"] is None
    assert list(policy["choices"]) == ["low", "high", "max"]
    assert policy["choices"]["low"] == {"reasoning_effort": "low"}


def test_all_editable_presets_match_saved_wire_format():
    for item in catalog():
        params = dict(preset=item["preset"], level=item["levels"][0], allowOverride=True)
        original = reasoning_config(ReasoningChoice(**params), "alias", {}, ["chat"])
        edited = reasoning_config(ReasoningChoice(**params, rows=item["rows"]), "alias", {}, ["chat"])
        assert original["choices"] == edited["choices"]


def test_known_and_unknown_models_allow_typed_custom_rows():
    rows = [dict(id="off", field="enable_thinking", value="false", kind="boolean"),
            dict(id="fast", label="Fast", field="custom.budget", value="512", kind="number")]
    for name in ("qwen3.8-flash", "unknown"):
        for override in (True, False):
            choice = ReasoningChoice(preset="custom", level="fast", allowOverride=override, rows=rows)
            config = reasoning_config(choice, name, {}, ["chat"])
            assert config["body"] == {"custom": {"budget": 512}}
            assert config["rows"][1]["label"] == "Fast"
            if override:
                assert config["choices"]["off"] == {"enable_thinking": False}
                assert config["labels"] == {"fast": "Fast"}
            else:
                assert "choices" not in config


@pytest.mark.parametrize("field,value,kind", [
    ("messages", "x", "string"), ("tools.type", "y", "string"), ("model", "x", "string"),
    ("custom", "nan", "number"), ("custom", "0", "boolean"),
])
def test_mapping_rejects_invalid_and_reserved_options(field, value, kind):
    choice = ReasoningChoice(preset="custom", level="low",
                             rows=[dict(id="low", field=field, value=value, kind=kind)])
    with pytest.raises(HTTPException):
        reasoning_config(choice, "custom", {}, ["chat"])
