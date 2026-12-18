"""Resolve model capacity before publishing or restoring an execution contract."""
from dataclasses import dataclass

from .token_budget import MODEL_CONTEXT_WINDOWS, model_context_window


@dataclass(frozen=True)
class Capacity:
    tokens: int
    source: str


def resolve_capacity(name: str, configured=0, output=0) -> Capacity:
    window = int(configured or 0)
    source = "configured"
    if not window:
        key = (name or "").strip().lower()
        if key in MODEL_CONTEXT_WINDOWS:
            window, source = model_context_window(key), "catalog"
        else:
            # A scheduling budget, not a claim about a provider's maximum.
            window, source = 256_000, "compatibility"
    if window < 1 or int(output or 0) < 0 or int(output or 0) >= window:
        raise ValueError("MODEL_CONTEXT_INVALID: configure a context window larger than the output limit")
    return Capacity(window, source)
