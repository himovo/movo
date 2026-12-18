"""Derived citations enforce access, scope, source versions and verbatim evidence."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
from fastapi import HTTPException
import pytest
from app.enterprise_capabilities.knowledge import source_evidence
from app.api.endpoints import knowledge_sources


def prepare(monkeypatch, **changes):
    doc = {'_id': 'doc', 'main_id': 'tenant', 'name': 'Original guide', 'status': 'indexed',
           'scope': 'organization', 'knowledge_base_id': 'kb', 'active_generation_id': 'v2', 'graph_generation_id': 'v2', **changes}
    monkeypatch.setattr(source_evidence, '_find_document_or_404', AsyncMock(return_value=doc))
    chunks = SimpleNamespace(find_one=AsyncMock(return_value={'text': 'A requires B.', 'chunk_stage': 'raw', 'page_no': 3}))
    monkeypatch.setattr(source_evidence, 'get_db', lambda: SimpleNamespace(knowledge_document_chunks=chunks))
    return chunks


def test_current_raw_passage_produces_original_locator(monkeypatch):
    chunks = prepare(monkeypatch)
    resolver = source_evidence.SourceResolver('tenant', 'user', ['kb'])
    row = asyncio.run(resolver.passage('doc', 'raw-c', 'v2', 'graph', 'A requires B'))
    assert row['chunkStage'] == 'raw' and row['pageNo'] == 3
    assert row['metadata']['document_title'] == 'Original guide'
    assert chunks.find_one.call_args.args[0]['generation_id'] == 'v2'


def test_derived_evidence_rejects_scope_stale_private_and_unsupported_quotes(monkeypatch):
    prepare(monkeypatch)
    for resolver, generation, quote in [
        (source_evidence.SourceResolver('tenant', 'user', ['other']), 'v2', ''),
        (source_evidence.SourceResolver('tenant', 'user', [], {'another'}), 'v2', ''),
        (source_evidence.SourceResolver('tenant', 'user', []), 'old', ''),
        (source_evidence.SourceResolver('tenant', 'user', []), 'v2', 'not in original'),
    ]:
        assert asyncio.run(resolver.passage('doc', 'raw-c', generation, 'graph', quote)) is None
    prepare(monkeypatch, scope='personal')
    assert asyncio.run(source_evidence.SourceResolver('tenant', 'user', []).passage('doc', 'c', 'v2', 'wiki')) is None


def test_denied_access_cannot_hydrate_evidence(monkeypatch):
    prepare(monkeypatch)
    monkeypatch.setattr(source_evidence, '_find_document_or_404', AsyncMock(side_effect=HTTPException(403)))
    assert asyncio.run(source_evidence.SourceResolver('tenant', 'user', []).passage('doc', 'c', 'v2', 'graph')) is None


def test_source_endpoint_supports_raw_and_rejects_stale_version(monkeypatch):
    monkeypatch.setattr(knowledge_sources, '_current_scope', AsyncMock(return_value=('user', 'tenant')))
    monkeypatch.setattr(knowledge_sources, '_find_document_or_404', AsyncMock(return_value={'active_generation_id': 'v2'}))
    chunks = SimpleNamespace(find_one=AsyncMock(return_value={'chunk_id': 'raw-c', 'chunk_stage': 'raw', 'text': 'Original'}))
    monkeypatch.setattr(knowledge_sources, 'get_db', lambda: {'knowledge_document_chunks': chunks})
    row = asyncio.run(knowledge_sources.get_knowledge_source_chunk('doc', 'raw-c', None, 'v2'))
    assert row['chunkStage'] == 'raw'
    with pytest.raises(HTTPException) as error:
        asyncio.run(knowledge_sources.get_knowledge_source_chunk('doc', 'raw-c', None, 'v1'))
    assert error.value.status_code == 409
