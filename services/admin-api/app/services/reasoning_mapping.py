"""Compile editable, ordered levels into server-owned request fragments."""
import math
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field

RESERVED = set("""
model messages tools tool_choice functions function_call parallel_tool_calls stream stream_options
api_key authorization headers base_url extra_headers extra_body extra_query timeout response_format
temperature top_p max_tokens max_completion_tokens stop user metadata store modalities audio logprobs
logit_bias n seed service_tier prompt input instructions previous_response_id web_search_options
frequency_penalty presence_penalty prediction safety_identifier prompt_cache_key top_logprobs
constructor prototype __proto__
""".split())


class MappingRow(BaseModel):
    id: str = Field(pattern=r"^[a-z]{1,16}$")
    label: str = Field(default="", max_length=40)
    field: str = Field(pattern=r"^[A-Za-z][A-Za-z0-9_]{0,63}(\.[A-Za-z][A-Za-z0-9_]{0,63}){0,4}$")
    kind: Literal["string", "boolean", "number"]
    value: str = Field(min_length=1, max_length=128)

    def body(self) -> dict:
        parts = self.field.split(".")
        if parts[0].lower() in RESERVED or any(p in {"constructor", "prototype"} for p in parts):
            raise HTTPException(400, "invalid_reasoning_field")
        value = self.value
        if self.kind == "boolean":
            if value not in ("true", "false"):
                raise HTTPException(400, "invalid_reasoning_boolean")
            value = value == "true"
        elif self.kind == "number":
            try:
                value = float(value)
                if not math.isfinite(value) or abs(value) > 2**53 - 1:
                    raise ValueError
                if value.is_integer():
                    value = int(value)
            except ValueError as exc:
                raise HTTPException(400, "invalid_reasoning_number") from exc
        elif not value.strip():
            raise HTTPException(400, "invalid_reasoning_value")
        for part in reversed(parts):
            value = {part: value}
        return value


def describe(level, body):
    path = []
    while isinstance(body, dict):
        key, body = next(iter(body.items()))
        path.append(key)
    return dict(id=level, label="", field=".".join(path),
                kind="boolean" if isinstance(body, bool) else "string",
                value=str(body).lower() if isinstance(body, bool) else body)


def compile_mapping(rows, level, allow_override):
    if any(not row.label.strip() and row.id not in {
        "off", "none", "on", "minimal", "low", "medium", "high", "xhigh", "max"
    } for row in rows):
        raise HTTPException(400, "reasoning_label_required")
    choices = {row.id: row.body() for row in rows}
    if len(choices) != len(rows) or (level and level not in choices):
        raise HTTPException(400, "invalid_model_reasoning")
    result = dict(preset="custom", level=level, rows=[row.model_dump() for row in rows],
                  body=choices.get(level))
    if allow_override:
        result["choices"] = choices
        result["labels"] = {row.id: row.label.strip() for row in rows if row.label.strip()}
    return result
