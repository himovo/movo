import asyncio

from app.api.routes import knowledge_rebuild


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, *_):
        return self

    def limit(self, count):
        self.rows = self.rows[:count]
        return self

    async def to_list(self, *, length):
        return self.rows[:length]


class Documents:
    def __init__(self):
        self.queries = []
        self.updates = []

    def find(self, query):
        self.queries.append(query)
        return Cursor([{
            "_id": "doc-1", "main_id": "tenant", "knowledge_base_id": "kb",
            "storage_key": "source.md", "status": "indexed", "parse_status": "succeeded",
        }])

    async def update_one(self, query, patch):
        self.updates.append((query, patch))
        return type("Result", (), {"matched_count": 1})()


def test_batch_rebuild_scopes_documents_and_stages_generation(monkeypatch):
    collection = Documents()
    db = type("Database", (), {"knowledge_documents": collection})()
    monkeypatch.setattr(knowledge_rebuild, "get_db", lambda: db)

    async def parse_settings(_main_id):
        return {"minChunkSize": 800, "chunkSize": 1500, "chunkOverlap": 80}

    monkeypatch.setattr(knowledge_rebuild, "get_effective_parse_settings", parse_settings)
    monkeypatch.setattr(knowledge_rebuild, "_request_document_parse", lambda *_args, **_kwargs: "job-1")
    result = asyncio.run(knowledge_rebuild.rebuild_knowledge_batch(
        knowledge_rebuild.RebuildBatchRequest(knowledgeBaseId="kb"),
        {"main_id": "tenant"},
    ))
    assert collection.queries[0]["main_id"] == "tenant"
    assert collection.queries[0]["knowledge_base_id"] == "kb"
    assert result["queuedDocumentIds"] == ["doc-1"]
    assert collection.updates[0][1]["$set"]["pending_generation_id"]
