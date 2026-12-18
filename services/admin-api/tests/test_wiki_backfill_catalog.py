"""Wiki backfill candidates stay tenant-scoped and pageable."""

import mongomock
import pytest
from fastapi import HTTPException

from app.services import wiki_backfill_catalog


class AsyncCursor:
    def __init__(self, cursor):
        self.cursor = cursor

    def sort(self, *args):
        self.cursor = self.cursor.sort(*args)
        return self

    def skip(self, amount):
        self.cursor = self.cursor.skip(amount)
        return self

    def limit(self, amount):
        self.cursor = self.cursor.limit(amount)
        return self

    def __aiter__(self):
        self.items = iter(self.cursor)
        return self

    async def __anext__(self):
        try:
            return next(self.items)
        except StopIteration:
            raise StopAsyncIteration


class AsyncCollection:
    def __init__(self, collection):
        self.collection = collection

    def find(self, *args, **kwargs):
        return AsyncCursor(self.collection.find(*args, **kwargs))

    def aggregate(self, pipeline):
        return AsyncCursor(self.collection.aggregate(pipeline))

    async def update_one(self, *args, **kwargs):
        return self.collection.update_one(*args, **kwargs)

    async def find_one(self, *args, **kwargs):
        return self.collection.find_one(*args, **kwargs)

    async def count_documents(self, selector):
        return self.collection.count_documents(selector)


class AsyncDatabase:
    def __init__(self):
        self.raw = mongomock.MongoClient().wiki_catalog

    def __getitem__(self, name):
        return AsyncCollection(self.raw[name])

    def __getattr__(self, name):
        return AsyncCollection(self.raw[name])


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_search_directory_descendants_and_pagination(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(wiki_backfill_catalog, "get_db", lambda: db)
    db.raw.knowledge_directories.insert_many([
        {"_id": "parent", "main_id": "tenant", "deleted_at": None, "path_ids": []},
        {"_id": "child", "main_id": "tenant", "deleted_at": None, "path_ids": ["parent"]},
        {"_id": "grandchild", "main_id": "tenant", "deleted_at": None, "path_ids": ["parent", "child"]},
        {"_id": "foreign", "main_id": "other", "deleted_at": None, "path_ids": []},
    ])
    db.raw.knowledge_documents.insert_many([
        {"_id": "a", "main_id": "tenant", "name": "Expense guide A", "knowledge_base_id": "parent", "scope": "organization", "status": "indexed", "deleted_at": None},
        {"_id": "b", "main_id": "tenant", "name": "Expense guide B", "knowledge_base_id": "child", "scope": "organization", "status": "indexed", "deleted_at": None},
        {"_id": "f", "main_id": "tenant", "name": "Expense guide C", "knowledge_base_id": "grandchild", "scope": "organization", "status": "indexed", "deleted_at": None},
        {"_id": "c", "main_id": "tenant", "name": "Other guide", "knowledge_base_id": "child", "scope": "organization", "status": "indexed", "deleted_at": None},
        {"_id": "d", "main_id": "tenant", "name": "Expense personal", "knowledge_base_id": "child", "scope": "personal", "status": "indexed", "deleted_at": None},
        {"_id": "e", "main_id": "other", "name": "Expense foreign", "knowledge_base_id": "foreign", "scope": "organization", "status": "indexed", "deleted_at": None},
    ])
    first = await wiki_backfill_catalog.list_candidates("tenant", query="expense", directory_id="parent", page=1, page_size=1)
    second = await wiki_backfill_catalog.list_candidates("tenant", query="expense", directory_id="parent", page=2, page_size=1)
    third = await wiki_backfill_catalog.list_candidates("tenant", query="expense", directory_id="parent", page=3, page_size=1)
    assert first["total"] == second["total"] == third["total"] == 3
    assert {first["items"][0]["id"], second["items"][0]["id"], third["items"][0]["id"]} == {"a", "b", "f"}


@pytest.mark.anyio
async def test_unassigned_and_foreign_directory_boundary(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(wiki_backfill_catalog, "get_db", lambda: db)
    db.raw.knowledge_directories.insert_one({"_id": "foreign", "main_id": "other", "deleted_at": None})
    db.raw.knowledge_documents.insert_one({"_id": "root", "main_id": "tenant", "name": "Root guide", "status": "indexed", "deleted_at": None})
    result = await wiki_backfill_catalog.list_candidates("tenant", query="", directory_id="__unassigned__", page=1, page_size=20)
    assert [item["id"] for item in result["items"]] == ["root"]
    with pytest.raises(HTTPException) as error:
        await wiki_backfill_catalog.list_candidates("tenant", query="", directory_id="foreign", page=1, page_size=20)
    assert error.value.status_code == 404
