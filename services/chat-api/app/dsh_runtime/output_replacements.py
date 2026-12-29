"""Only explicit replacements of already produced outputs affect delivery."""

from typing import Any, Iterable


def replaced_actions(events: Iterable[dict[str, Any]]) -> set[str]:
    available: set[str] = set()
    replaced: set[str] = set()
    for event in events:
        if event.get("type") != "item.completed":
            continue
        payload = event.get("payload") or {}
        kind = event.get("item_kind")
        if kind in {"artifact", "tool"}:
            available.update(str(key) for key in (
                event.get("item_id"), payload.get("callId"), payload.get("artifact_id"),
            ) if key)
        elif kind == "steering" and payload.get("phase") == "incorporated":
            replaced.update(key for key in payload.get("replaces") or []
                            if isinstance(key, str) and key in available)
    return replaced


def is_replaced(event: dict[str, Any], replaced: set[str]) -> bool:
    payload = event.get("payload") or {}
    return any(str(key) in replaced for key in (
        event.get("item_id"), payload.get("callId"), payload.get("artifact_id"),
        payload.get("source_action_id"),
    ) if key)
