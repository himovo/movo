"""Parallel retrieval respects independent switches and partial failure."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
import importlib
import pytest

module = importlib.import_module('app.enterprise_capabilities.knowledge.unified_search')
from app.enterprise_capabilities.knowledge.unified_evidence import fuse_evidence


def item(channel, chunk='c'):
    return {'documentId': 'doc', 'chunkId': chunk, 'generationId': 'v1', 'chunkStage': 'raw',
            'text': 'Original passage', 'contextualText': 'Original passage',
            'matchedBy': [channel], 'metadata': {'document_title': 'Guide'}}


def setup(monkeypatch, retrieval):
    collection = SimpleNamespace(find_one=AsyncMock(return_value={'config': {'retrieval': retrieval}}))
    monkeypatch.setattr(module, 'get_db', lambda: SimpleNamespace(knowledge_document_settings=collection))
    context = SimpleNamespace(tenant_id='tenant', user_id='user', action_id='action', turn_context={}, publish_progress=AsyncMock())
    return context


def test_old_settings_skip_derived_branches(monkeypatch):
    ctx = setup(monkeypatch, {})
    original = AsyncMock(return_value={'items': [item('original')]})
    wiki, graph = AsyncMock(), AsyncMock()
    monkeypatch.setattr(module, 'original_search', original)
    monkeypatch.setattr(module, 'retrieve_wiki', wiki)
    monkeypatch.setattr(module, 'search_graph', graph)
    result = asyncio.run(module.unified_search({'query': 'question'}, ctx))
    assert result['branches']['wiki']['status'] == 'disabled'
    assert result['branches']['graph']['status'] == 'disabled'
    assert result['answer'] == ''
    wiki.assert_not_called()
    graph.assert_not_called()
    assert result['_execution_evidence_bundle']['sources'][0]['source_anchor']['generationId'] == 'v1'
    assert result['_execution_evidence_bundle']['results']


def test_all_branches_start_together_and_graph_failure_preserves_results(monkeypatch):
    ctx = setup(monkeypatch, {'wikiEnabled': True, 'graphEnabled': True})
    started = set()
    async def run(channel):
        started.add(channel)
        for _ in range(10):
            if len(started) == 3:
                break
            await asyncio.sleep(0)
        assert len(started) == 3
        if channel == 'graph':
            raise RuntimeError('backend unavailable')
        return {'items': [item(channel)]}
    monkeypatch.setattr(module, 'original_search', lambda *a: run('original'))
    monkeypatch.setattr(module, 'retrieve_wiki', lambda **k: run('wiki'))
    monkeypatch.setattr(module, 'search_graph', lambda **k: run('graph'))
    result = asyncio.run(module.unified_search({'query': 'question'}, ctx))
    assert result['retrieval_status'] == 'completed'
    assert result['branches']['graph']['status'] == 'failed'
    assert len(result['items']) == 1
    assert result['items'][0]['matchedBy'] == ['original', 'wiki']
    assert len(result['_execution_evidence_bundle']['sources']) == 1


def test_all_failed_is_unavailable_not_empty(monkeypatch):
    ctx = setup(monkeypatch, {})
    monkeypatch.setattr(module, 'original_search', AsyncMock(side_effect=asyncio.TimeoutError))
    result = asyncio.run(module.unified_search({'query': 'question'}, ctx))
    assert result['retrieval_status'] == 'service_unavailable'
    assert result['total'] is None
    assert result['branches']['original']['status'] == 'timeout'


def test_disabled_direct_wiki_read_does_not_bypass_switch(monkeypatch):
    ctx = setup(monkeypatch, {})
    wiki = AsyncMock()
    monkeypatch.setattr(module, 'retrieve_wiki', wiki)
    result = asyncio.run(module.unified_search({'query': 'wiki:page'}, ctx))
    wiki.assert_not_called()
    assert result['items'] == []


def test_fusion_reserves_space_and_preserves_quote():
    graph_item = item('graph', 'g')
    graph_item['text'] = graph_item['contextualText'] = 'x' * 9000 + 'supports the relationship' + 'x' * 9000
    graph_item['quote'] = 'supports the relationship'
    items, truncated = fuse_evidence({'original': {'items': [item('original')]}, 'graph': {'items': [graph_item]}}, 2, 6000)
    assert len(items) == 2 and truncated
    assert 'supports the relationship' in items[1]['text']


def test_model_packet_keeps_graph_evidence_and_stores_source_anchors_separately(monkeypatch):
    ctx = setup(monkeypatch, {'graphEnabled': True})
    original = item('original')
    original['metadata']['sourceAnchor'] = {'boxes': ['layout' * 1000]}
    graph = {**original, 'matchedBy': ['graph']}
    relation = {'source': 'Project', 'type': 'lead', 'target': 'Person',
                'documentId': 'doc', 'chunkId': 'c', 'quote': 'Original passage'}
    monkeypatch.setattr(module, 'original_search', AsyncMock(return_value={'items': [original]}))
    monkeypatch.setattr(module, 'search_graph', AsyncMock(return_value={'items': [graph], 'relations': [relation]}))
    payload = asyncio.run(module.unified_search({'query': 'Who leads the project?'}, ctx))
    bundle = payload.pop('_execution_evidence_bundle')
    source = bundle['sources'][0]
    assert source['source_anchor']['boxes']
    assert set(payload['items'][0]) == {'text', 'matchedBy', 'citation_link'}
    assert payload['graph_relations'][0]['evidence'] == [source['citation_id']]
    assert payload['items'][0]['citation_link'] == '#knowledge-source=' + module.quote(source['citation_id'], safe='')
    assert 'layout' not in str(payload)
