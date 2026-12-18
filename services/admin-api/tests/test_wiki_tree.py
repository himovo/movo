"""Wiki tree operations preserve readable pages and prevent invalid moves."""

import mongomock
import pytest
from fastapi import HTTPException

from app.services import wiki_tree, wiki_read_state


class AsyncCursor:
    def __init__(self, cursor):
        self.cursor = cursor

    def sort(self, *args):
        self.cursor = self.cursor.sort(*args)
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

    async def find_one(self, *args, **kwargs):
        return self.collection.find_one(*args, **kwargs)

    async def insert_one(self, *args, **kwargs):
        return self.collection.insert_one(*args, **kwargs)

    async def update_one(self, *args, **kwargs):
        return self.collection.update_one(*args, **kwargs)

    async def update_many(self, *args, **kwargs):
        return self.collection.update_many(*args, **kwargs)


class AsyncDatabase:
    def __init__(self):
        self.raw = mongomock.MongoClient().wiki_test

    def __getitem__(self, name):
        return AsyncCollection(self.raw[name])

    def __getattr__(self, name):
        return self[name]


@pytest.fixture
def wiki_db(monkeypatch):
    db = AsyncDatabase()
    monkeypatch.setattr(wiki_tree, "get_db", lambda: db)
    monkeypatch.setattr(wiki_read_state, "get_db", lambda: db)
    return db.raw


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_legacy_page_is_readable_and_can_become_parent(wiki_db):
    wiki_db.knowledge_wiki_pages.insert_many([
        {"_id": "invoice", "main_id": "tenant", "status": "active", "kind": "concept", "title": "Invoice"},
        {"_id": "vat", "main_id": "tenant", "status": "active", "kind": "entity", "title": "VAT Invoice"},
    ])
    initial = await wiki_tree.list_tree("tenant")
    assert {node["pageId"] for node in initial} == {"invoice", "vat"}
    invoice = next(node for node in initial if node["pageId"] == "invoice")
    vat = next(node for node in initial if node["pageId"] == "vat")
    await wiki_tree.update_node("tenant", vat["id"], parent_id=invoice["id"], title=None,
                                relation_kind="type_of", sort_order=2, actor="admin")
    updated = await wiki_tree.list_tree("tenant")
    moved = next(node for node in updated if node["pageId"] == "vat")
    assert moved["parentId"] == invoice["id"]
    assert moved["relationKind"] == "type_of"
    assert moved["sortOrder"] == 2
    with pytest.raises(HTTPException) as error:
        await wiki_tree.update_node("tenant", invoice["id"], parent_id=vat["id"], title=None,
                                    relation_kind="subtopic", sort_order=0, actor="admin")
    assert error.value.status_code == 409


@pytest.mark.anyio
async def test_category_lifecycle_and_relation_boundary(wiki_db):
    category = await wiki_tree.create_category("tenant", "Finance", None, "admin")
    child = await wiki_tree.create_category("tenant", "Expenses", category["_id"], "admin")
    with pytest.raises(HTTPException) as error:
        await wiki_tree.update_node("tenant", child["_id"], parent_id=category["_id"], title=None,
                                    relation_kind="type_of", sort_order=0, actor="admin")
    assert error.value.status_code == 422
    with pytest.raises(HTTPException) as error:
        await wiki_tree.delete_category("tenant", category["_id"], "admin")
    assert error.value.status_code == 409
    await wiki_tree.delete_category("tenant", child["_id"], "admin")
    await wiki_tree.delete_category("tenant", category["_id"], "admin")
    assert await wiki_tree.list_tree("tenant") == []


@pytest.mark.anyio
async def test_new_tree_nodes_are_unread_per_admin_until_opened(wiki_db):
    existing = await wiki_tree.create_category("tenant", "Existing", None, "admin")
    initial = await wiki_read_state.with_read_state("tenant", "admin-1", await wiki_tree.list_tree("tenant"))
    assert not initial[0]["unread"]

    added = await wiki_tree.create_category("tenant", "Added", None, "admin")
    baseline_time = wiki_db.knowledge_wiki_read_baselines.find_one({"_id": "tenant:admin-1"})["at"]
    wiki_db.knowledge_wiki_nodes.update_one({"_id": added["_id"]}, {"$set": {"created_at": baseline_time}})
    first_user = await wiki_read_state.with_read_state("tenant", "admin-1", await wiki_tree.list_tree("tenant"))
    assert {node["id"] for node in first_user if node["unread"]} == {added["_id"]}
    second_user = await wiki_read_state.with_read_state("tenant", "admin-2", await wiki_tree.list_tree("tenant"))
    assert not any(node["unread"] for node in second_user)

    with pytest.raises(HTTPException) as error:
        await wiki_read_state.mark_read("another-tenant", "admin-1", added["_id"])
    assert error.value.status_code == 404

    await wiki_read_state.mark_read("tenant", "admin-1", added["_id"])
    after_read = await wiki_read_state.with_read_state("tenant", "admin-1", await wiki_tree.list_tree("tenant"))
    assert not any(node["unread"] for node in after_read)

    another = await wiki_tree.create_category("tenant", "Another", None, "admin")
    await wiki_read_state.mark_all_read("tenant", "admin-1")
    after_bulk = await wiki_read_state.with_read_state("tenant", "admin-1", await wiki_tree.list_tree("tenant"))
    assert not any(node["unread"] for node in after_bulk)
    other_user = await wiki_read_state.with_read_state("tenant", "admin-2", await wiki_tree.list_tree("tenant"))
    assert {node["id"] for node in other_user if node["unread"]} == {another["_id"]}

    future = await wiki_tree.create_category("tenant", "Future", None, "admin")
    read_through = wiki_db.knowledge_wiki_read_baselines.find_one({"_id": "tenant:admin-1"})["read_through_at"]
    wiki_db.knowledge_wiki_nodes.update_one({"_id": future["_id"]}, {"$set": {"created_at": read_through}})
    next_visit = await wiki_read_state.with_read_state("tenant", "admin-1", await wiki_tree.list_tree("tenant"))
    assert {node["id"] for node in next_visit if node["unread"]} == {future["_id"]}
    assert existing["_id"] != added["_id"]
