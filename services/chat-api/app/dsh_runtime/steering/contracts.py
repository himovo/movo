"""Steering is a command on a specific assistant message, never a new prompt."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.api.chat_attachments import Attachment
from app.knowledge_references.models import KnowledgeReference


def run_metadata(message_id, context):
    items = [item for kind in ("documents", "images") for item in (context or {}).get(kind) or []]
    return {"run_id": message_id, "generation": message_id,
            "initial_bytes": sum(max(0, int(item.get("size") or 0)) for item in items)}


class Admission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(default="", max_length=8000)
    knowledge_references: list[KnowledgeReference] = Field(default_factory=list, max_length=20)


class DesktopAdmission(Admission):
    device_id: str = Field(min_length=1, max_length=256)
    message_id: str = Field(min_length=1, max_length=256)
    has_files: bool = False
    approval_action_id: str | None = Field(default=None, min_length=1, max_length=256)
    method: Literal["GET", "POST", "PATCH", "DELETE"] = "POST"


class Command(Admission):
    session_id: str = Field(min_length=1, max_length=256)
    run_id: str = Field(min_length=1, max_length=256)
    generation: str = Field(min_length=1, max_length=256)
    request_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,128}$")
    expected_revision: int | None = Field(default=None, ge=1)
    images: list[Attachment] = Field(default_factory=list, max_length=20)
    documents: list[Attachment] = Field(default_factory=list, max_length=20)
    approval_action_id: str | None = Field(default=None, min_length=1, max_length=256)
    replaces: list[str] = Field(default_factory=list, max_length=50)
