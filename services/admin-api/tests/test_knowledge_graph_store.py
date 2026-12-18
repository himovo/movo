"""Graph reads reject stale, deleted, and foreign evidence."""

import pytest

from app.services import knowledge_graph_store
from test_wiki_backfill_catalog import AsyncDatabase


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_graph_uses_only_current_live_source_chunks(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(knowledge_graph_store, "get_db", lambda: db)
    db.raw.knowledge_documents.insert_many([
        {"_id": "good", "main_id": "tenant", "name": "Expense guide", "scope": "organization", "status": "indexed",
         "deleted_at": None, "active_generation_id": "v2", "graph_generation_id": "v2"},
        {"_id": "stale", "main_id": "tenant", "name": "Old guide", "scope": "organization", "status": "indexed",
         "deleted_at": None, "active_generation_id": "v2", "graph_generation_id": "v1"},
    ])
    db.raw.knowledge_document_chunks.insert_many([
        {"_id": "a", "main_id": "tenant", "document_id": "good", "generation_id": "v2", "chunk_id": "c1", "deleted_at": None},
        {"_id": "b", "main_id": "tenant", "document_id": "good", "generation_id": "v2", "chunk_id": "c2", "deleted_at": None},
        {"_id": "c", "main_id": "tenant", "document_id": "stale", "generation_id": "v1", "chunk_id": "old", "deleted_at": None},
    ])

    def rows(_main_id, _center, _query, _limit):
        mentions = [{"id": id_, "name": name, "kind": "concept", "description": "", "document": document,
                     "search_match": id_ == "expense",
                     "generation": generation, "chunk": chunk,
                     "attributes": ['Phase\uff1a active', 'Phase: active'],
                     "attribute_quotes": ['Source', 'Source']}
                    for id_, name, document, generation, chunk in [
                        ("expense", "Expense form", "good", "v2", "c1"),
                        ("invoice", "Invoice", "good", "v2", "c2"),
                        ("old", "Outdated", "stale", "v1", "old"),
                    ]]
        facts = [
            {"id": "f1", "source": "expense", "target": "invoice", "type": "REQUIRES", "description": "",
             "quote": "requires an invoice", "document": "good", "generation": "v2", "chunk": "c1",
             "assertion": "conditional", "qualifiers": '[{"label":"Scope","value":"Travel","quote":"Travel requires invoice","chunkIds":["c2"]}]'},
            {"id": "f2", "source": "old", "target": "invoice", "type": "USES", "description": "",
             "quote": "old claim", "document": "stale", "generation": "v1", "chunk": "old"},
        ]
        return mentions, facts, 3

    monkeypatch.setattr(knowledge_graph_store, "_read_rows", rows)
    result = await knowledge_graph_store.read_graph("tenant")
    assert {node["title"] for node in result["nodes"]} == {"Expense form", "Invoice"}
    assert all(node['attributes'] == ['Phase: active'] for node in result['nodes'])
    assert all(len(node['attributeEvidence']) == 1 for node in result['nodes'])
    assert [(edge["type"], len(edge["evidence"])) for edge in result["edges"]] == [("REQUIRES", 1)]
    assert result['edges'][0]['evidence'][0]['assertion'] == 'conditional'
    assert result['edges'][0]['evidence'][0]['qualifiers'] == []
    db.raw.knowledge_document_chunks.update_one({'_id': 'b'}, {'$set': {'text': 'Travel requires invoice'}})
    qualified = await knowledge_graph_store.read_graph('tenant')
    assert qualified['edges'][0]['evidence'][0]['qualifiers'][0]['value'] == 'Travel'
    search = await knowledge_graph_store.read_graph("tenant", query="Expense")
    assert [node["id"] for node in search["nodes"]] == ["expense", "invoice"]
    assert len(search["edges"]) == 1

    db.raw.knowledge_document_chunks.update_one({"_id": "a"}, {"$set": {"deleted_at": "now"}})
    result = await knowledge_graph_store.read_graph("tenant")
    assert [node["title"] for node in result["nodes"]] == ["Invoice"]
    assert result["edges"] == []
    search = await knowledge_graph_store.read_graph("tenant", query="Expense")
    assert search["nodes"] == [] and search["edges"] == []
