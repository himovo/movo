"""Detect provider overflow and protect tool continuations before dispatch."""
import json

from app.context_engine.model_capacity import resolve_capacity
from app.context_engine.token_budget import estimate_tokens
from app.llm.types import Role


class ContextOverflow(ValueError):
    pass


def is_context_overflow(exc: Exception) -> bool:
    body = getattr(exc, "body", None)
    if isinstance(body, dict) and isinstance(body.get("error"), dict):
        body = body["error"]
    fields = [str(exc), getattr(exc, "code", ""), getattr(exc, "type", "")]
    if isinstance(body, dict):
        fields.extend(body.get(key) for key in ("code", "type", "message"))
    text = " ".join(str(value) for value in fields if value).lower()
    return isinstance(exc, ContextOverflow) or any(marker in text for marker in (
        "context_length_exceeded", "context_window_exceeded", "exceed_context_size_error",
        "context_size_exceeded", "exceeds the available context size",
        "maximum context length", "context window exceeded", "context length exceeded",
        "prompt is too long", "input is too long", "too many tokens in the prompt",
    ))


def input_budget(config, max_tokens):
    output = int(max_tokens or (config.get("settings") or {}).get("max_output_tokens") or 0)
    return resolve_capacity(config["model_name"], config.get("max_context_tokens"), output).tokens - output


def check_tool_budget(messages, tools, budget):
    # Only guard tool continuations. Never reject the summarizer's own text request.
    if not budget or not messages or messages[-1].role != Role.TOOL:
        return
    def count(value):
        return estimate_tokens(json.dumps(value, ensure_ascii=False, separators=(",", ":")))

    used = count(tools) if tools else 0
    for message in messages:
        if isinstance(message.content, str):
            used += estimate_tokens(message.content)
        elif isinstance(message.content, list):
            # Image URLs may contain base64. They are not text tokens.
            used += sum(estimate_tokens(block.get("text", "")) for block in message.content
                        if isinstance(block, dict) and block.get("type") == "text")
        if message.tool_calls:
            used += count(message.tool_calls)
        if used > budget:
            raise ContextOverflow(
                f"Tool continuation exceeds estimated input budget ({budget} tokens). "
                "Reduce the result size or use pagination."
            )
