"""Graph task completion records the published generation independently of its selector."""

from app.tasks import graph_generation


def test_ready_status_records_graph_generation_without_argument_collision(monkeypatch):
    recorded = {}

    class Documents:
        def update_one(self, selector, update):
            recorded["selector"] = selector
            recorded["update"] = update

    class Database:
        knowledge_documents = Documents()

    monkeypatch.setattr(graph_generation, "get_db", lambda: Database())
    graph_generation._status("tenant", "document", "v2", status="ready", generation_id="v2")
    assert recorded["selector"]["active_generation_id"] == "v2"
    assert recorded["update"]["$set"]["graph_generation_id"] == "v2"


def test_payment_rejection_marks_graph_failed_without_retry(monkeypatch):
    import mongomock
    import pytest
    from app.services.model_request_error import ModelRequestError

    db = mongomock.MongoClient().graph_payment_failure
    db.knowledge_documents.insert_one({'_id': 'document', 'main_id': 'tenant', 'scope': 'organization',
                                      'status': 'indexed', 'active_generation_id': 'g1', 'deleted_at': None})
    db.knowledge_document_settings.insert_one({'main_id': 'tenant', 'kind': 'knowledge', 'config': {'graph': {'enabled': True}}})
    monkeypatch.setattr(graph_generation, 'get_db', lambda: db)
    monkeypatch.setattr(graph_generation, 'load_chunks', lambda *_args: [{'text': 'Source text'}])
    monkeypatch.setattr(graph_generation, 'extract_graph', lambda *_args, **_kwargs: (_ for _ in ()).throw(ModelRequestError(402)))
    with pytest.raises(ModelRequestError):
        graph_generation.graph_generation_task.apply(args=['tenant', 'document', 'g1', {'graph': {'modelInstanceId': 'model'}}], throw=True)
    document = db.knowledge_documents.find_one({'_id': 'document'})
    assert document['graph_status'] == 'failed'
    assert document['status'] == 'indexed'
    assert 'HTTP 402' in document['graph_error']


def test_legacy_document_without_active_generation_id_updates_graph_status(monkeypatch):
    import mongomock

    db = mongomock.MongoClient().graph_legacy
    db.knowledge_documents.insert_one({'_id': 'legacy', 'main_id': 'tenant', 'scope': 'organization',
                                      'status': 'indexed', 'deleted_at': None})
    db.knowledge_documents.insert_one({'_id': 'modern', 'main_id': 'tenant', 'scope': 'organization',
                                      'status': 'indexed', 'active_generation_id': 'g1', 'deleted_at': None})
    monkeypatch.setattr(graph_generation, 'get_db', lambda: db)
    graph_generation._status('tenant', 'legacy', '', status='running', stage='extracting', progress=5)
    graph_generation._status('tenant', 'modern', '', status='running', stage='extracting', progress=5)
    assert db.knowledge_documents.find_one({'_id': 'legacy'})['graph_status'] == 'running'
    assert 'graph_status' not in db.knowledge_documents.find_one({'_id': 'modern'})


def test_disabled_graph_marks_queued_document_failed(monkeypatch):
    import mongomock

    db = mongomock.MongoClient().graph_disabled
    db.knowledge_documents.insert_one({
        '_id': 'doc', 'main_id': 'tenant', 'scope': 'organization',
        'status': 'indexed', 'active_generation_id': 'g1', 'deleted_at': None,
        'graph_status': 'queued',
    })
    db.knowledge_document_settings.insert_one({'main_id': 'tenant', 'kind': 'knowledge', 'config': {'graph': {'enabled': False}}})
    monkeypatch.setattr(graph_generation, 'get_db', lambda: db)

    graph_generation.graph_generation_task.apply(args=['tenant', 'doc', 'g1', {'graph': {'modelInstanceId': 'model'}}], throw=True)
    document = db.knowledge_documents.find_one({'_id': 'doc'})
    assert document['graph_status'] == 'failed'
    assert document['graph_error'] == 'Graph was disabled'
