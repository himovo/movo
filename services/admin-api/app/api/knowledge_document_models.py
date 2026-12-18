"""Request models for document metadata."""

from pydantic import BaseModel, Field, field_validator


class DocumentUpdatePayload(BaseModel):
    name: str = Field(min_length=1, max_length=180)
    description: str = Field(default='', max_length=2000)
    directoryId: str | None = Field(default=None)
    knowledgeBaseId: str = Field(default='', max_length=120)
    tags: list[str] = Field(default_factory=list)
    status: str = Field(default='uploaded', pattern=r'^(uploaded|pending_parse|parsed|indexed|failed)$')

    @field_validator('name')
    @classmethod
    def nonempty_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError('knowledge_document_name_required')
        return value
