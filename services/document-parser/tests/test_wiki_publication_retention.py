"""Relearning preserves published and unrelated document contributions."""

import mongomock
from app.services import wiki_store


def test_reconciliation_retains_published_source_until_release_switch(monkeypatch):
    db = mongomock.MongoClient().wiki_retention
    monkeypatch.setattr(wiki_store, 'get_db', lambda: db)
    monkeypatch.setattr(wiki_store, 'protected_generations', lambda *_: {'old'})
    for name in ('rebuild_links', 'reconcile_tree', 'rebuild_index'):
        monkeypatch.setattr(wiki_store, name, lambda *_: None)
    db.knowledge_wiki_pages.insert_one({'_id': 'shared', 'main_id': 'tenant', 'title': 'Shared topic',
        'sources': [{'documentId': 'physical', 'generationId': 'old', 'details': 'Published claim'},
                    {'documentId': 'other', 'generationId': 'other-generation', 'details': 'Independent claim'}]})
    incoming = [{'id': 'shared', 'title': 'Shared topic', 'kind': 'concept',
                 'source': {'documentId': 'physical', 'generationId': 'new', 'details': 'New claim'}}]
    wiki_store.reconcile_document('tenant', 'physical', 'new', incoming)
    page = db.knowledge_wiki_pages.find_one({'_id': 'shared'})
    assert {(source['documentId'], source['generationId']) for source in page['sources']} == {
        ('physical', 'old'), ('physical', 'new'), ('other', 'other-generation')}
    monkeypatch.setattr(wiki_store, 'protected_generations', lambda *_: {'new'})
    wiki_store.reconcile_document('tenant', 'physical', 'new', incoming)
    page = db.knowledge_wiki_pages.find_one({'_id': 'shared'})
    assert len(page['sources']) == 2
    assert {source['details'] for source in page['sources']} == {'New claim', 'Independent claim'}
