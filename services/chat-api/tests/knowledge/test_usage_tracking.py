import pytest
from app.enterprise_capabilities.knowledge import usage_tracking
from app.enterprise_capabilities.evidence.foundation import normalize_evidence_bundle


@pytest.fixture
def anyio_backend():
    return 'asyncio'


@pytest.mark.anyio
async def test_only_cited_supported_targets_count_once_per_answer(monkeypatch):
    items = [{'citation_ref': 'd:a'}, {'citation_ref': 'd:b'}]
    usage_tracking.attach_usage_targets(items, [{'id': 'p', 'sourceRefs': ['d:a']}], [
        {'documentId': 'd', 'chunkId': 'a', 'sourceId': 's', 'targetId': 't'}])
    assert items[1]['usageTargets'] == []
    result = {'content': 'Evidence', 'meta': {'citation_id': 'd:a',
        'provenance': 'unified_knowledge_retrieval', 'retrieval_channels': ['graph', 'wiki'],
        'usage_targets': items[0]['usageTargets']}}
    bundle = normalize_evidence_bundle({'results': [result, result]})
    writes = []
    async def record(*args):
        writes.append(args)
    monkeypatch.setattr(usage_tracking, 'record_usage', record)
    await usage_tracking.record_answer_usage('tenant', 'turn', bundle, 'No source link')
    assert writes == []
    await usage_tracking.record_answer_usage('tenant', 'turn', bundle, '[1](#knowledge-source=d%3Aa)')
    assert set(writes) == {('tenant', 'graph', 's', 'question', 'turn'),
                          ('tenant', 'graph', 't', 'question', 'turn'),
                          ('tenant', 'wiki', 'p', 'question', 'turn')}


@pytest.mark.anyio
async def test_tracking_failures_do_not_break_answer_delivery(monkeypatch):
    async def fail(*args):
        raise RuntimeError('Storage unavailable')
    monkeypatch.setattr(usage_tracking, 'record_usage', fail)
    await usage_tracking.record_answer_usage('t', 'm', {'results': [{'meta': {
        'citation_id': 'd:a', 'retrieval_channels': ['wiki'], 'provenance': 'unified_knowledge_retrieval',
        'usage_targets': [{'kind': 'wiki', 'id': 'p'}]}}]}, '[1](#knowledge-source=d%3Aa)')
