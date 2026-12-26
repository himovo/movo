"""Validate only the submitted turn. Session history belongs to the server."""

from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.api.chat_attachments import Attachment
from app.knowledge_references.models import KnowledgeReference


class Message(BaseModel):
    role: str
    content: str
    images: list[Attachment] | None = None
    documents: list[Attachment] | None = None
    knowledge_references: list[KnowledgeReference] = Field(default_factory=list, max_length=20)


class ChatRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    messages: list[Message]
    reasoning_level: str | None = Field(default=None, alias="reasoningLevel", pattern=r"^[a-z]{1,16}$")
    model: str | None = None
    model_id: str | None = Field(default=None, alias="modelId")
    output_spec: dict[str, Any] | None = None
    upstream_context: dict[str, Any] | None = None
    knowledge_qa_enabled: bool = Field(
        default=False,
        alias="knowledgeQaEnabled",
        description="Strict internal-knowledge-only mode. False keeps DSH automatic retrieval enabled.",
    )
    knowledge_base_ids: list[str] | None = Field(default=None, alias="knowledgeBaseIds")
    timezone: str | None = Field(default=None, min_length=1, max_length=100)

    @field_validator("messages", mode="before")
    @classmethod
    def current_turn(cls, rows: Any) -> Any:
        # Older clients replay the transcript, including generated files whose
        # metadata is not an upload contract. Select before parsing attachments.
        if not isinstance(rows, list) or len(rows) < 2:
            return rows
        for row in reversed(rows):
            role = row.get("role") if isinstance(row, dict) else getattr(row, "role", None)
            if not isinstance(role, str):
                raise ValueError("Invalid message role")
            if role.strip().lower() == "user":
                return [row]
        return []
