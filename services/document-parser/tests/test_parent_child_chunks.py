from app.services.parent_child_chunks import attach_parent_chunks
from app.services import parent_context


def _child(number: int, heading: str, text: str) -> dict:
    return {
        "chunkId": f"chunk_{number:06d}", "text": text,
        "titlePath": [heading], "contentType": "text",
        "sourceChunkIds": [f"raw_{number:06d}"],
    }


def test_parent_links_adjacent_children_without_crossing_sections():
    children = [
        _child(1, "Travel", "Lodging limit is 500."),
        _child(2, "Travel", "Exceptions require approval."),
        _child(3, "Meals", "Meals have a separate limit."),
    ]
    updated, parents = attach_parent_chunks(children)
    assert len(parents) == 1
    assert updated[0]["parentChunkId"] == updated[1]["parentChunkId"]
    assert "parentChunkId" not in updated[2]
    assert parents[0]["sourceChunkIds"] == ["raw_000001", "raw_000002"]


def test_parent_context_keeps_child_id_and_bounds_prompt_text(monkeypatch):
    class Collection:
        def find(self, query, *_projection):
            if query.get("chunk_stage") == "rag":
                return [{"document_id": "doc", "chunk_id": "chunk_1", "parent_chunk_id": "parent_1"}]
            return [{"document_id": "doc", "chunk_id": "parent_1", "text": "alpha child evidence and nearby conditions"}]

    class Database:
        def __getitem__(self, _name):
            return Collection()

    monkeypatch.setattr(parent_context, "get_db", lambda: Database())
    result = parent_context.expand_parent_context(
        [{"documentId": "doc", "chunkId": "chunk_1", "text": "child evidence"}],
        main_id="tenant", total_chars=20,
    )
    assert result[0]["chunkId"] == "chunk_1"
    assert "child evidence" in result[0]["contextualText"]
    assert len(result[0]["contextualText"]) <= 20
