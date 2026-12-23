"""Projection and access policy for the read-only token audit surface."""
import re
from typing import Any

from fastapi import HTTPException

# Existing authenticated administrators keep current reporting rights. A future
# server-side role resolver can supply an explicit (possibly empty) grant set.
DEFAULT = frozenset({"statistics", "cost", "content", "execution", "calls"})


def permissions(admin: dict) -> dict[str, bool]:
    grants = admin.get("token_audit_grants", DEFAULT)
    allowed = DEFAULT.intersection(grants) if isinstance(grants, (list, set, frozenset, tuple)) else set()
    if "statistics" not in allowed:
        raise HTTPException(403, "Token statistics not permitted")
    return {key: key in allowed for key in (*sorted(DEFAULT), "preview", "download")}


def require(access: dict, key: str) -> None:
    if not access.get(key):
        raise HTTPException(403, "Token audit permission required")


def visible_summary(summary: dict, access: dict) -> dict:
    if access["cost"]:
        return summary
    return {k: v for k, v in summary.items() if "cost" not in k.lower() and "priced" not in k.lower()}


_RESOURCE = re.compile(r"(?i)(?:[a-z][a-z0-9+.-]{0,16}://|//|(?:sandbox|blob|file|data):|/(?:api|files|artifacts)/)[^\s<>\"']+")
_LINK = re.compile(r"!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)")
_TOOL = re.compile(r"[a-zA-Z_][a-zA-Z0-9_.-]{0,63}")


def safe_text(value: Any) -> str:
    text = _LINK.sub(r"\1", str(value or ""))
    return _RESOURCE.sub("[redacted]", text)


def attachments(message: dict) -> list[dict]:
    cards = []
    seen = set()
    for field in ("images", "documents"):
        entries = list(message.get(field) or [])
        if field == "documents":
            entries.extend(e["payload"] for e in message.get("execution_events") or []
                           if isinstance(e, dict) and e.get("item_kind") == "artifact"
                           and e.get("type") == "item.completed" and isinstance(e.get("payload"), dict))
        for entry in entries:
            doc = entry if isinstance(entry, dict) else {}
            if doc.get("visibility") == "internal" or doc.get("lifecycle") == "intermediate":
                continue
            name = str(doc.get("filename") or doc.get("title") or "")
            name = safe_text(re.split(r"[/\\]", re.split(r"[?#]", name)[0])[-1])[:200]
            kind = name.rsplit(".", 1)[-1] if "." in name else str(doc.get("type") or "")
            kind = kind.lower() if re.fullmatch("[a-zA-Z0-9]{1,12}", kind) else "file"
            if field == "images" or kind in {"png", "jpg", "jpeg", "webp", "gif", "svg", "bmp"}:
                kind = "image"
            identity = doc.get("object_path") or doc.get("local_artifact_id") or doc.get("id") or name
            if name and message.get("role") == "assistant":
                identity = name.casefold()
            if identity and str(identity) in seen:
                continue
            if identity:
                seen.add(str(identity))
            size = doc.get("size_bytes") or doc.get("size")
            cards.append({"name": name, "kind": kind, "size": size if isinstance(size, int) and size > 0 else None})
    return cards


def tool_key(name: Any) -> str:
    return name if isinstance(name, str) and _TOOL.fullmatch(name) else "tool"


async def call_tools(db, tenant, rows):
    # Project only function names for this page. Never send arguments or raw responses.
    ids = [r["request_id"] for r in rows if r.get("request_id")]
    if not ids:
        return {}
    tools = {r["request_id"]: [tool_key(n) for n in r.get("call_tools") or []] for r in rows if r.get("request_id")}
    async for row in db.token_usage_logs.find(
        {"main_id": tenant, "request_id": {"$in": ids}},
        {"request_id": 1, "response_payload.choices.message.tool_calls.function.name": 1,
         "response_payload.choices.delta.tool_calls.function.name": 1},
    ):
        response = row.get("response_payload")
        if not isinstance(response, dict):
            continue
        names = tools.get(row["request_id"], [])
        for choice in response.get("choices") or []:
            if not isinstance(choice, dict):
                continue
            part = choice.get("message") or choice.get("delta")
            if isinstance(part, dict):
                for call in part.get("tool_calls") or []:
                    if isinstance(call, dict) and isinstance(call.get("function"), dict):
                        name = call["function"].get("name")
                        if name:
                            names.append(tool_key(name))
        tools[row["request_id"]] = list(dict.fromkeys(names))
    return tools
