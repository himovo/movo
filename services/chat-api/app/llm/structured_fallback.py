from __future__ import annotations

import json
import re
from collections.abc import Iterator
from typing import Any, Type

from pydantic import BaseModel, ValidationError

from app.llm.types import Message, Role

# Consume quoted prose as a unit so examples like "use {" cannot open a
# candidate. Once a container starts, its entire span belongs to that root.
_ROOT_TOKEN = re.compile(r'"(?:[^"\\]|\\.)*"|[\[{]')


def build_structured_fallback_messages(messages: list[Message], schema: Type[BaseModel]) -> list[Message]:
    schema_text = json.dumps(schema.model_json_schema(), ensure_ascii=False, default=str)
    instruction = (
        "Return only valid JSON matching this JSON schema. "
        "Do not include markdown fences, explanations, comments, or extra text. "
        "If a field is unknown, use the schema-compatible empty value.\n\n"
        f"JSON schema:\n{schema_text}"
    )
    return [Message(role=Role.SYSTEM, content=instruction)] + list(messages or [])


def _extract_balanced_json(cleaned: str, start: int) -> tuple[str, int]:
    stack: list[str] = []
    in_string = False
    escape = False
    for index in range(start, len(cleaned)):
        char = cleaned[index]
        if in_string:
            if escape:
                escape = False
            elif char == "\\":
                escape = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
            continue
        if char == "{":
            stack.append("}")
        elif char == "[":
            stack.append("]")
        elif char in {"}", "]"}:
            if stack and stack[-1] == char:
                stack.pop()
            if not stack:
                return cleaned[start : index + 1], index + 1
    return cleaned[start:] + "".join(reversed(stack)), len(cleaned)


def _candidates(raw: str) -> Iterator[str]:
    text = str(raw or "").strip()
    if not text:
        yield "{}"
        return
    cleaned = text.replace("```json", "```").strip()
    if cleaned.startswith("```") and cleaned.endswith("```"):
        cleaned = cleaned[3:-3].strip()
    offset = 0
    found = False
    while match := _ROOT_TOKEN.search(cleaned, offset):
        offset = match.end()
        if cleaned[match.start()] == '"':
            continue
        candidate, offset = _extract_balanced_json(cleaned, match.start())
        found = True
        yield candidate
    if not found:
        yield cleaned


def extract_json_text(raw: str) -> str:
    fallback = None
    for candidate in _candidates(raw):
        if fallback is None:
            fallback = candidate
        try:
            json.loads(candidate)
        except (ValueError, RecursionError):
            continue
        return candidate
    return fallback or ""


def validate_structured_text(raw: str, schema: Type[BaseModel]) -> BaseModel:
    # A syntactically valid example may precede the actual structured result.
    candidates = _candidates(raw)
    first = next(candidates)
    try:
        return schema.model_validate_json(first)
    except ValidationError:
        for candidate in candidates:
            try:
                return schema.model_validate_json(candidate)
            except ValidationError:
                continue
        raise


def sanitize_structured_fallback_kwargs(kwargs: dict[str, Any]) -> dict[str, Any]:
    prepared = dict(kwargs or {})
    prepared.pop("stream", None)
    prepared.pop("response_format", None)
    prepared.pop("tools", None)
    prepared.pop("tool_choice", None)
    return prepared
