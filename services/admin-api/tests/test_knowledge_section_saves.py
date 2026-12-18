import asyncio
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.api.routes import knowledge_settings as api


@pytest.mark.parametrize("order", [("wiki", "graph", "retrieval"), ("retrieval", "graph", "wiki")])
def test_settings_are_independent(monkeypatch, order):
    doc = {"config": {"vectorStore": {"apiKeyEncrypted": "original"}}}
    collection = AsyncMock()
    collection.find_one.return_value = doc
    monkeypatch.setattr(api, "get_db", lambda: {api.COLLECTION: collection})
    monkeypatch.setattr(api, "find_instance_by_id", AsyncMock(return_value={"status": "active", "capabilities": ["chat"]}))

    async def update(query, change, upsert):
        assert query == {"main_id": "tenant", "kind": "knowledge"}
        for key, value in change["$set"].items():
            assert key != "config"
            target = doc
            *path, field = key.split(".")
            for part in path:
                target = target.setdefault(part, {})
            target[field] = value

    collection.update_one.side_effect = update
    user = {"main_id": "tenant"}
    for key in order:
        value = ({"wikiEnabled": True, "graphEnabled": True} if key == "retrieval"
                 else {"enabled": True, "modelInstanceId": key, "autoGenerate": False})
        asyncio.run(api.save_knowledge_settings(api.KnowledgeSettingsPayload(**{key: value}), user))
    asyncio.run(api.save_parse_settings(api.KnowledgeParseSettingsPayload(), user))
    result = asyncio.run(api.save_knowledge_settings(api.KnowledgeSettingsPayload(vectorStore={}), user))
    for key in ("wiki", "graph"):
        assert result[key]["enabled"] and not result[key]["autoGenerate"]
        assert result[key]["modelInstanceId"] == key
        assert result["retrieval"][key + "Enabled"]
    assert doc["config"]["vectorStore"]["apiKeyEncrypted"] == "original"
    with pytest.raises(HTTPException) as failure:
        asyncio.run(api.save_knowledge_settings(api.KnowledgeSettingsPayload(graph={}, wiki={}, retrieval={}), user))
    assert failure.value.status_code == 409
    assert collection.update_one.await_count == 5
