"""Build bounded parent passages over existing retrieval chunks."""

from __future__ import annotations

from typing import Any


def attach_parent_chunks(
    children: list[dict[str, Any]], *, max_parent_chars: int = 7000,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Group adjacent text children by section without changing their source IDs."""
    parents: list[dict[str, Any]] = []
    pending: list[dict[str, Any]] = []

    def flush() -> None:
        if len(pending) < 2:
            pending.clear()
            return
        parent_id = f"parent_{len(parents) + 1:06d}"
        text = "\n\n".join(str(item["text"]) for item in pending)
        parent = {
            "chunkId": parent_id,
            "ordinal": len(parents),
            "text": text,
            "contextualText": text,
            "titlePath": list(pending[0].get("titlePath") or []),
            "pageNo": pending[0].get("pageNo"),
            "contentType": "text",
            "chunkStage": "parent",
            "sourceChunkIds": list(dict.fromkeys(
                str(source_id)
                for item in pending
                for source_id in item.get("sourceChunkIds") or []
            )),
            "metadata": {"childChunkIds": [str(item.get("chunkId") or "") for item in pending]},
        }
        parents.append(parent)
        for item in pending:
            item["parentChunkId"] = parent_id
        pending.clear()

    for child in children:
        text = str(child.get("text") or "").strip()
        kind = str(child.get("contentType") or "text")
        title = tuple(child.get("titlePath") or [])
        if kind in {"image", "table", "table_row"} or not text or len(text) > max_parent_chars:
            flush()
            continue
        if pending and (
            tuple(pending[-1].get("titlePath") or []) != title
            or pending[-1].get("pageNo") != child.get("pageNo")
            or sum(len(str(item.get("text") or "")) for item in pending) + len(text) > max_parent_chars
        ):
            flush()
        pending.append(child)
    flush()
    return children, parents
