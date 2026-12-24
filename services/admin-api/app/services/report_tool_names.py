"""Resolve historical tool names without importing the chat runtime."""
import hashlib
import re


def tool_kind(name: str) -> str:
    if name == "unknown":
        return "unknown"
    match = re.fullmatch(r"askai_(mcp|http)_[a-z0-9_]{1,80}_[0-9a-f]{10}", name)
    if not match:
        return "builtin"
    return "mcp" if match[1] == "mcp" else "external"


def register_tool(catalog: dict, doc: dict, meta: dict) -> None:
    kind = "mcp" if meta["kind"] == "mcp" else "http"
    labels = [meta["displayName"]]
    if kind == "mcp":
        labels.extend(str(t.get("name") or "").strip() for t in doc.get("discovered_tools") or [] if isinstance(t, dict))
    for label in labels:
        if not label:
            continue
        if label not in catalog:
            catalog[label] = meta
        else:
            # A legacy bare name cannot identify one of several servers.
            catalog[label] = {"kind": meta["kind"] if catalog[label].get("kind") == meta["kind"] else "external"}
        if doc.get("_id") is None:
            continue
        safe = re.sub(r"[^a-zA-Z0-9_]+", "_", label).strip("_").lower() or "tool"
        digest = hashlib.sha256(f"{kind}:{doc['_id']}:{label}".encode()).hexdigest()[:10]
        catalog[f"askai_{kind}_{safe[:80]}_{digest}"] = meta
