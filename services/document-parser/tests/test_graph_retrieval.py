"""Answer graph reads use independent switches and pre-limit document scopes."""
from contextlib import contextmanager
from types import SimpleNamespace
from app.services import graph_retrieval


def test_generation_disabled_still_allows_enabled_answer_retrieval(monkeypatch):
    config = {'config': {'graph': {'enabled': False}, 'retrieval': {'graphEnabled': True}}}
    monkeypatch.setattr(graph_retrieval, 'get_db', lambda: SimpleNamespace(knowledge_document_settings=SimpleNamespace(find_one=lambda *a: config)))
    captured = {}
    class Driver:
        def execute_query(self, query, **params):
            captured.update(params)
            assert 'fact.document IN $documents' in query
            assert 'f.document IN $documents' in query
            return [], None, None
    @contextmanager
    def driver():
        yield Driver()
    monkeypatch.setattr(graph_retrieval, 'graph_driver', driver)
    result = graph_retrieval.search_graph_evidence('tenant', 'Aster modules', document_ids=['selected'])
    assert result['status'] == 'empty'
    assert captured['tenant'] == 'tenant' and captured['documents'] == ['selected']


def test_disabled_answer_retrieval_does_not_connect_to_graph(monkeypatch):
    monkeypatch.setattr(graph_retrieval, 'get_db', lambda: SimpleNamespace(knowledge_document_settings=SimpleNamespace(find_one=lambda *a: {'config': {'graph': {'enabled': True}}})))
    def fail():
        raise AssertionError('must not connect')
    monkeypatch.setattr(graph_retrieval, 'graph_driver', fail)
    assert graph_retrieval.search_graph_evidence('tenant', 'question')['status'] == 'disabled'
