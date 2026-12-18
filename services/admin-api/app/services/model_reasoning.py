"""Chat Completions presets. An absent setting leaves the provider in control."""
import re
from .reasoning_mapping import MappingRow, compile_mapping, describe

from fastapi import HTTPException
from pydantic import BaseModel, Field


class ReasoningChoice(BaseModel):
    preset: str = Field(max_length=64)
    level: str = Field(max_length=16)
    rows: list[MappingRow] | None = Field(default=None, min_length=1, max_length=16)
    allowOverride: bool = False


# Patterns match upstream model IDs, never display names. Opaque endpoint IDs
# can use an explicitly selected preset.
PRESETS = {
    "DeepSeek V4": (r"deepseek-v4(?:\.1)?-(?:flash|pro)", ["off", "low", "high", "max"]),
    "Qwen3.7 Plus / Max": (r"qwen3\.7-(?:plus|max)", ["off", "on"]),
    "Qwen3.8 Flash / Max": (r"qwen3\.8-(?:flash|max)", ["off", "low", "medium", "xhigh"]),
    "Qwen4 Max": (r"qwen4-max", ["off", "low", "high", "xhigh"]),
    "Doubao Seed 2.0 Pro": (r"doubao-seed-2-0-pro", ["off", "low", "medium", "high"]),
    "GLM-5.3 / 5.4": (r"glm-5\.(?:3(?:-flash)?|4)", ["low", "high", "max"]),
    "GLM-5.2": (r"glm-5\.2", ["off", "high", "max"]),
    "GLM-4.7 / 5 / 5.1": (r"glm-(?:4\.7|5|5\.1)", ["off", "on"]),
    "enable_thinking": ("", ["off", "on"]),
    "thinking.type": ("", ["off", "on"]),
    "reasoning_effort": ("", ["none", "minimal", "low", "medium", "high", "xhigh", "max"]),
}


def balanced_level(levels: list[str]) -> str:
    if "medium" in levels:
        return "medium"
    if "high" in levels and "max" in levels:
        return "high"
    if "high" in levels and "xhigh" in levels:
        return "high"
    return ""


def catalog():
    return [{"preset": name, "pattern": pattern, "levels": levels, "balanced": balanced_level(levels),
             "rows": [describe(key, _body(name, key)) for key in levels]}
            for name, (pattern, levels) in PRESETS.items()]


def reasoning_config(choice: ReasoningChoice | None, model: str, provider: dict, capabilities: list[str]):
    if choice is None:
        return None
    name, level = choice.preset, choice.level
    if choice.rows is not None:
        if provider.get("provider_type") == "azure_openai" or not {"chat", "text"}.intersection(capabilities):
            raise HTTPException(400, "invalid_model_reasoning")
        return compile_mapping(choice.rows, level, choice.allowOverride)
    known = next((key for key, (pattern, _) in PRESETS.items()
                  if pattern and re.fullmatch(pattern + r"(?:-\d{4,8})?", model.strip().lower())), None)
    if (provider.get("provider_type") == "azure_openai" or not {"chat", "text"}.intersection(capabilities)
            or name not in PRESETS or (level not in PRESETS[name][1] and not (choice.allowOverride and not level)) or (known and known != name)):
        raise HTTPException(status_code=400, detail="invalid_model_reasoning")
    result = {"preset": name, "level": level, "body": _body(name, level) if level else None}
    if choice.allowOverride:
        result["choices"] = {key: _body(name, key) for key in PRESETS[name][1]}
    return result


def _body(name: str, level: str) -> dict:
    if name == "enable_thinking" or (name.startswith("Qwen") and level in ("off", "on")):
        body = {"enable_thinking": level == "on"}
    elif name.startswith("Doubao") and level == "off":
        body = {"reasoning_effort": "minimal"}
    elif level in ("on", "off"):
        body = {"thinking": {"type": "enabled" if level == "on" else "disabled"}}
    else:
        body = {"reasoning_effort": level}
    return body
