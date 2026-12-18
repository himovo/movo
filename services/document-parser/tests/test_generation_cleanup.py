from app.services.vector_store import WeaviateVectorStore


def test_cleanup_removes_only_inactive_generation(monkeypatch):
    store = WeaviateVectorStore({"endpoint": "http://127.0.0.1:1", "collectionName": "TestChunks"})
    removed = []

    def request(method, path, body=None, *, allow_404=False):
        if method == "GET":
            return {"class": "TestChunks"}
        if method == "POST":
            return {"data": {"Get": {"TestChunks": [
                {"chunkId": "chunk_000001"},
                {"chunkId": "g_new_chunk_000001"},
                {"chunkId": "g_old_chunk_000001"},
            ]}}}
        removed.append(path)
        return {}

    monkeypatch.setattr(store, "_request_json", request)
    deleted = store.delete_obsolete_chunks(
        main_id="tenant", document_id="doc", active_generation_id="new",
    )
    assert deleted == 2
    assert len(removed) == 2
