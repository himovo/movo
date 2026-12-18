"""Resolve derived knowledge to current, authorized original passages."""

from typing import Any
from app.core.db import get_db
from app.api.endpoints.knowledge_sources import _find_document_or_404
from fastapi import HTTPException


class SourceResolver:
    def __init__(self, tenant_id: str, user_id: str, directories: list[str], document_ids: set[str] | None = None):
        self.tenant_id, self.user_id = tenant_id, user_id
        self.directories, self.document_ids = directories, document_ids
        self.documents: dict[str, dict | None] = {}

    async def document(self, document_id: str, organization_only: bool = True):
        if self.document_ids is not None and document_id not in self.document_ids:
            return None
        if document_id not in self.documents:
            try:
                doc = await _find_document_or_404(document_id, self.tenant_id, self.user_id)
                if self.directories and str(doc.get('knowledge_base_id') or '') not in self.directories:
                    doc = None
                self.documents[document_id] = doc
            except (LookupError, PermissionError, HTTPException):
                self.documents[document_id] = None
        doc = self.documents[document_id]
        if doc and organization_only and doc.get("scope") == "personal":
            return None
        return doc

    async def passage(self, document_id: str, chunk_id: str, generation_id: str, channel: str, quote: str = '') -> dict[str, Any] | None:
        doc = await self.document(document_id, organization_only=channel != "original")
        if not doc or str(doc.get('active_generation_id') or '') != generation_id:
            return None
        if channel != 'original' and doc.get('status') != 'indexed':
            return None
        if channel == 'graph' and str(doc.get('graph_generation_id') or '') != generation_id:
            return None
        chunk = await get_db().knowledge_document_chunks.find_one({
            'main_id': self.tenant_id, 'document_id': document_id, 'chunk_id': chunk_id,
            'generation_id': {'$in': ['', None]} if not generation_id else generation_id, 'deleted_at': None,
        })
        if not chunk:
            return None
        text = str(chunk.get('text') or '')
        if not text or (quote and quote not in text):
            return None
        metadata = dict(chunk.get('metadata') or {})
        return {
            'documentId': document_id, 'chunkId': chunk_id, 'generationId': generation_id,
            'chunkStage': chunk.get('chunk_stage') or 'rag', 'text': text, 'contextualText': text,
            'pageNo': chunk.get('page_no'), 'titlePath': chunk.get('title_path') or [],
            'sourceChunkIds': chunk.get('source_chunk_ids') or [], 'contentType': chunk.get('content_type') or 'text',
            'metadata': {**metadata, 'document_title': doc.get('name') or '', 'knowledge_scope': doc.get('scope') or 'organization'},
            'matchedBy': [channel], 'quote': quote,
        }
