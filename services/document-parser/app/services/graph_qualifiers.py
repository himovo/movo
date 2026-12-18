"""Decode optional fact qualifiers from version-compatible Neo4j properties."""

import json


def decode_qualifiers(value) -> list[dict]:
    try:
        items = json.loads(value) if isinstance(value, str) else value
    except (ValueError, TypeError):
        return []
    return [item for item in items if isinstance(item, dict) and item.get('label') and item.get('value') and item.get('quote')] if isinstance(items, list) else []


def decode_state_evidence(value) -> dict:
    try:
        item = json.loads(value) if isinstance(value, str) else value
    except (ValueError, TypeError):
        return {}
    return item if isinstance(item, dict) and item.get('quote') and isinstance(item.get('chunkIds'), list) else {}
