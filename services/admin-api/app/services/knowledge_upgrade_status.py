"""Project index upgrade state without changing document availability."""

from typing import Any


def upgrade_status(document: dict[str, Any]) -> str:
    pending = bool(document.get("pending_generation_id"))
    if pending and (
        document.get("parse_status") == "failed" or document.get("index_status") == "failed"
    ):
        return "rebuild_failed"
    if pending:
        return "rebuilding"
    if document.get("active_generation_id"):
        return "ready_new"
    if document.get("status") == "indexed":
        return "ready_legacy"
    return "not_ready"
