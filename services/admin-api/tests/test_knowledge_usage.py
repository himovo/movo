"""Usage counts are isolated, idempotent and attached without read side effects."""

import pytest
from fastapi import HTTPException
from app.services import usage_store
from app.api.routes import knowledge_usage
from test_wiki_backfill_catalog import AsyncDatabase


@pytest.fixture
def anyio_backend():
    return 'asyncio'


@pytest.mark.anyio
async def test_usage_replays_channels_and_tenants(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(usage_store, 'get_db', lambda: db)
    for _ in range(3):
        await usage_store.record_usage('a', 'wiki', 'p', 'question', 'turn-1')
    await usage_store.record_usage('a', 'wiki', 'p', 'question', 'turn-2')
    await usage_store.record_usage('a', 'wiki', 'p', 'view', 'open-1')
    await usage_store.record_usage('b', 'wiki', 'p', 'view', 'open-1')
    await usage_store.record_usage('a', 'graph', 'p', 'view', 'open-1')
    assert await usage_store.usage_counts('a', 'wiki', ['p']) == {'p': {'questionCount': 2, 'viewCount': 1}}
    nodes = [{'id': 'p'}, {'id': 'new'}]
    for _ in range(2):
        await usage_store.enrich_usage('a', 'wiki', nodes, db=db)
    assert nodes[1]['usage'] == {'questionCount': 0, 'viewCount': 0}
    assert db.raw.knowledge_usage_events.count_documents({}) == 5
    assert await usage_store.usage_counts('a', 'wiki', []) == {}


@pytest.mark.anyio
async def test_views_reject_foreign_missing_and_stale_targets(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(knowledge_usage, 'get_db', lambda: db)
    monkeypatch.setattr(usage_store, 'get_db', lambda: db)
    payload = knowledge_usage.ViewEvent(eventId='00000000-0000-4000-8000-000000000001')
    db.raw.knowledge_wiki_pages.insert_one({'_id': 'p', 'main_id': 'a', 'status': 'active'})
    assert await knowledge_usage.record_view('wiki', 'p', payload, {'main_id': 'a', '_id': 'u'}) == {'questionCount': 0, 'viewCount': 1}
    assert await knowledge_usage.record_view('wiki', 'p', payload, {'main_id': 'a', '_id': 'u'}) == {'questionCount': 0, 'viewCount': 1}
    with pytest.raises(HTTPException) as error:
        await knowledge_usage.record_view('wiki', 'p', payload, {'main_id': 'b'})
    assert error.value.status_code == 404
    async def empty(*args, **kwargs):
        return {'nodes': []}
    monkeypatch.setattr(knowledge_usage, 'read_graph', empty)
    with pytest.raises(HTTPException):
        await knowledge_usage.record_view('graph', 'gone', payload, {'main_id': 'a'})
    assert db.raw.knowledge_usage_events.count_documents({}) == 1


def test_admin_and_chat_share_the_same_usage_contract():
    from pathlib import Path
    root = Path(__file__).resolve().parents[3]
    assert (root / 'services/admin-api/app/services/usage_store.py').read_text() == (
        root / 'services/chat-api/app/enterprise_capabilities/knowledge/usage_store.py').read_text()


@pytest.mark.anyio
async def test_bulk_metrics_are_bounded_and_tenant_scoped(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(usage_store, 'get_db', lambda: db)
    await usage_store.record_usage('a', 'wiki', 'p', 'view', 'open')
    assert await knowledge_usage.get_usage('wiki', 'p,p', {'main_id': 'a'}) == {'p': {'questionCount': 0, 'viewCount': 1}}
    assert await knowledge_usage.get_usage('wiki', 'p', {'main_id': 'b'}) == {}
    with pytest.raises(HTTPException) as error:
        await knowledge_usage.get_usage('wiki', ','.join(str(i) for i in range(101)), {'main_id': 'a'})
    assert error.value.status_code == 422
