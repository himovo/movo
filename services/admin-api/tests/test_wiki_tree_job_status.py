"""Wiki tree maintenance status remains tenant-scoped."""

import asyncio
from datetime import datetime, timezone

from app.api.routes import knowledge_wiki_tree


class Jobs:
    async def find_one(self, selector, sort):
        assert selector == {"main_id": "tenant"}
        assert sort == [("created_at", -1)]
        return {"_id": "tree-job", "status": "running", "stage": "placing",
                "error": "", "updated_at": datetime.now(timezone.utc)}


def test_tree_status_returns_latest_tenant_job(monkeypatch):
    db = type("Database", (), {"knowledge_wiki_tree_jobs": Jobs()})()
    monkeypatch.setattr(knowledge_wiki_tree, "get_db", lambda: db)
    result = asyncio.run(knowledge_wiki_tree.get_rebuild_status({"main_id": "tenant"}))
    assert result["jobId"] == "tree-job"
    assert result["status"] == "running" and result["stage"] == "placing"
