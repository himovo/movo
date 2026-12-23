import io
import json
import urllib.request
from unittest.mock import Mock

import mongomock
import pytest

from app.services import embedding_provider, generated_questions, graph_extraction, knowledge_usage, reranker_provider, wiki_llm


@pytest.fixture
def meter(monkeypatch):
    db = mongomock.MongoClient().usage
    db.token_usage_logs.create_index("request_id", unique=True)
    monkeypatch.setattr(knowledge_usage, "get_db", lambda: db)
    for module in (wiki_llm, embedding_provider, generated_questions, reranker_provider):
        monkeypatch.setattr(module, "resolve_model_instance", lambda *_: {
            "baseUrl": "https://example.invalid", "apiKey": "secret", "modelName": "provider-model",
            "providerType": "openai", "providerCode": "test",
        })
    return db.token_usage_logs


def response(content, usage):
    return io.BytesIO(json.dumps({
        "usage": usage, "choices": [{"message": {"content": content}}],
        "data": [{"index": 0, "embedding": [1]}], "results": [{"index": 0, "relevance_score": 1}],
    }).encode())


def test_knowledge_sources_and_batch_accounting(meter, monkeypatch):
    chat = {"prompt_tokens": 10, "completion_tokens": 2, "total_tokens": 12}
    fetch = Mock(side_effect=[
        response("{}", chat), response("{}", chat), response('["What is it?"]', chat),
        response("", {"total_tokens": 7}), response("", {"total_tokens": 9}),
        response("", {"input_tokens": 3}),
    ])
    monkeypatch.setattr(urllib.request, "urlopen", fetch)
    for call in (wiki_llm.call_json, graph_extraction.call_json):
        call("tenant", "chat", "private instruction", "private text")
    config = {
        "_mainId": "tenant", "questionGeneration": {"enabled": True, "modelInstanceId": "chat"},
        "embedding": {"modelInstanceId": "embedding", "batchSize": 1},
        "retrieval": {"rerank": {"enabled": True, "modelInstanceId": "rank"}},
    }
    assert generated_questions.generate_questions({"text": "private text"}, config) == ["What is it?"]
    assert embedding_provider.embed_texts(["a", "b"], config) == [[1], [1]]
    reranker_provider.rerank("search", [{"text": "a"}], config)
    rows = list(meter.find())
    assert [r["stage"] for r in rows] == [
        "knowledge_wiki", "knowledge_graph", "knowledge_questions",
        "knowledge_embedding", "knowledge_embedding", "knowledge_rerank",
    ]
    assert sum(r["total_tokens"] for r in rows) == 55
    assert sum(r["prompt_tokens"] for r in rows) == 49
    assert all(r["main_id"] == "tenant" and r["report_only"] and not r["user_request_id"] for r in rows)
    assert all("settlement_due" not in r and "settlement_pending" not in r for r in rows)
    assert "secret" not in str(rows) and "private" not in str(rows)


def test_parse_error_is_metered_and_missing_usage_is_not_invented(meter, monkeypatch):
    monkeypatch.setattr(urllib.request, "urlopen", Mock(side_effect=[
        response("invalid", {"input_tokens": 4, "output_tokens": 2}), response("{}", {}),
    ]))
    with pytest.raises(ValueError):
        wiki_llm.call_json("tenant", "model", "system", "user")
    assert wiki_llm.call_json("tenant", "model", "system", "user") == {}
    assert meter.count_documents({}) == 1
    assert meter.find_one()["total_tokens"] == 6


def test_meter_failure_never_replays_a_model_call(meter, monkeypatch):
    fetch = Mock(return_value=response("{}", {"total_tokens": 4}))
    monkeypatch.setattr(urllib.request, "urlopen", fetch)
    monkeypatch.setattr(knowledge_usage, "get_db", Mock(side_effect=RuntimeError("unavailable")))
    assert wiki_llm.call_json("tenant", "model", "system", "user") == {}
    fetch.assert_called_once()


def test_adaptive_embedding_batches_meter_only_returned_results(meter, monkeypatch):
    provider = Mock(side_effect=[
        embedding_provider.EmbeddingProviderError("maximum batch size is 1"),
        {"data": [{"embedding": [1]}], "usage": {"prompt_tokens": 4}},
        {"data": [{"embedding": [2]}], "usage": {"total_tokens": 6}},
    ])
    monkeypatch.setattr(embedding_provider, "_open_json_with_retry", provider)
    result = embedding_provider.embed_texts(["first", "second"], {
        "_mainId": "tenant", "embedding": {"modelInstanceId": "embedding"},
    })
    assert result == [[1], [2]]
    assert provider.call_count == 3
    assert [row["total_tokens"] for row in meter.find()] == [4, 6]


def test_azure_embedding_and_no_cross_tenant_fallback(meter, monkeypatch):
    settings = embedding_provider.settings
    monkeypatch.setattr(settings, "azure_embedding_endpoint", "https://example.invalid")
    monkeypatch.setattr(settings, "azure_embedding_api_key", "secret")
    monkeypatch.setattr(settings, "azure_embedding_deployment_name", "deployment")
    monkeypatch.setattr(urllib.request, "urlopen", Mock(side_effect=[
        response("", {"total_tokens": 5}), response("", {"total_tokens": 10}),
    ]))
    config = {"embedding": {"provider": "default_azure"}}
    embedding_provider.embed_texts(["document"], {**config, "_mainId": "tenant"})
    embedding_provider.embed_texts(["query"], config)
    assert meter.count_documents({}) == 1
    assert meter.find_one({"main_id": "tenant", "model_name": "deployment"})["prompt_tokens"] == 5
