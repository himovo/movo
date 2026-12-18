from app.services import question_index
from app.services import generated_questions


class _Collection:
    def __init__(self, rows):
        self.rows = rows

    def find(self, _query):
        return self.rows


class _Database:
    def __init__(self, rows):
        self.rows = rows

    def __getitem__(self, _name):
        return _Collection(self.rows)


def test_question_hit_resolves_to_original_chunk_and_source(monkeypatch):
    monkeypatch.setattr(question_index, "get_db", lambda: _Database([{
        "document_id": "doc", "chunk_id": "chunk_000001", "text": "Original rule",
        "contextual_text": "Policy section. Original rule", "source_chunk_ids": ["raw_000001"],
        "title_path": ["Policy"], "page_no": 2, "ordinal": 0,
    }]))
    hits = [{
        "documentId": "doc", "chunkId": "chunk_000001_q1",
        "text": "What does the rule say?", "sourceChunkIds": ["chunk_000001"],
        "score": 0.8,
    }]
    result = question_index.resolve_question_hits(hits, main_id="tenant")
    assert result[0]["chunkId"] == "chunk_000001"
    assert result[0]["text"] == "Original rule"
    assert result[0]["sourceChunkIds"] == ["raw_000001"]


def test_question_generation_keeps_unique_bounded_aliases(monkeypatch):
    monkeypatch.setattr(generated_questions, "resolve_model_instance", lambda *_: {
        "baseUrl": "https://example.test/v1", "modelName": "test-model",
        "apiKey": "test-key", "providerType": "openai_compatible", "apiVersion": "",
    })

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

    monkeypatch.setattr(generated_questions.urllib.request, "urlopen", lambda *_args, **_kwargs: Response())
    monkeypatch.setattr(generated_questions.json, "load", lambda _: {
        "choices": [{"message": {"content": '["What is the limit?", "What is the limit?", "Who approves exceptions?"]'}}],
    })
    result = generated_questions.generate_questions(
        {"text": "The limit is 500. Exceptions require manager approval."},
        {"_mainId": "tenant", "questionGeneration": {"enabled": True, "modelInstanceId": "model", "questionCount": 3}},
    )
    assert result == ["What is the limit?", "Who approves exceptions?"]
