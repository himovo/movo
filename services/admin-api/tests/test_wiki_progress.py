"""Wiki document status exposes worker checkpoints to the admin UI."""

import asyncio

from app.api.routes import knowledge_wiki


class Cursor:
    def sort(self, *_args):
        return self

    def __aiter__(self):
        self.items = iter([{"_id": "doc", "name": "Expense policy", "wiki_status": "running",
                            "wiki_stage": "writing", "wiki_progress": 72,
                            "wiki_page_count": 0, "active_generation_id": "g1"}])
        return self

    async def __anext__(self):
        try:
            return next(self.items)
        except StopIteration:
            raise StopAsyncIteration


class Collection:
    def find(self, selector, _projection):
        assert selector["main_id"] == "tenant"
        assert selector["status"] == "indexed"
        return Cursor()


def test_document_status_returns_progress_and_stage(monkeypatch):
    db = type("Database", (), {"knowledge_documents": Collection()})()
    monkeypatch.setattr(knowledge_wiki, "get_db", lambda: db)
    items = asyncio.run(knowledge_wiki.list_backfill_documents({"main_id": "tenant"}))
    assert len(items) == 1
    assert items[0]["stage"] == "writing"
    assert items[0]["progress"] == 72
