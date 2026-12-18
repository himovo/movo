from app.domain.jobs import RetrievalSearchRequest
from app.services import retrieval_service


def test_generated_questions_participate_only_in_hybrid_retrieval(monkeypatch):
    config = {
        "retrieval": {"mode": "vector", "topN": 10, "candidateTopK": 10},
        "questionGeneration": {"enabled": False},
        "context": {"expandParentChunks": False},
    }
    chunk_store = object()
    question_store = object()
    calls = []

    monkeypatch.setattr(retrieval_service, "_effective_config", lambda _main_id: config)
    monkeypatch.setattr(retrieval_service, "embed_query", lambda _query, _config: [0.1])
    monkeypatch.setattr(retrieval_service, "get_vector_store", lambda _config: chunk_store)
    monkeypatch.setattr(retrieval_service, "question_store", lambda _store: question_store)
    monkeypatch.setattr(retrieval_service, "exact_identifier_candidates", lambda *_args, **_kwargs: [])
    monkeypatch.setattr(retrieval_service, "resolve_question_hits", lambda hits, **_kwargs: hits)

    def search(**kwargs):
        calls.append((kwargs["store"], kwargs["mode"]))
        if kwargs["store"] is question_store:
            return [{"documentId": "doc", "chunkId": "question-hit"}]
        return [{"documentId": "doc", "chunkId": "original-hit"}]

    monkeypatch.setattr(retrieval_service, "_search_authorized_candidates", search)

    vector = retrieval_service.search_knowledge(RetrievalSearchRequest(
        query="question", mainId="tenant", retrievalMode="vector",
    ))
    assert (question_store, "vector") not in calls
    assert [item["chunkId"] for item in vector["items"]] == ["original-hit"]

    calls.clear()
    hybrid = retrieval_service.search_knowledge(RetrievalSearchRequest(
        query="question", mainId="tenant", retrievalMode="hybrid",
    ))
    assert (question_store, "vector") in calls
    assert {item["chunkId"] for item in hybrid["items"]} == {"original-hit", "question-hit"}
