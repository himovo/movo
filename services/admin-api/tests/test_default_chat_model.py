import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId
from fastapi import HTTPException

from app.api.routes import models
from app.repositories import model_repository
from app.services.model_reasoning import catalog


def test_default_model_updates_only_target_and_previous_defaults(monkeypatch):
    target = ObjectId()
    instance = {"_id": target, "model_name": "qwen3.8-flash", "provider_id": ObjectId(),
                "status": "active", "capabilities": ["chat"]}
    monkeypatch.setattr(models, "find_instance_by_id", AsyncMock(return_value=instance))
    monkeypatch.setattr(models, "find_provider_by_id", AsyncMock(return_value={"provider_type": "openai_compatible"}))
    collection = AsyncMock()
    collection.update_one.return_value = SimpleNamespace(matched_count=1)
    monkeypatch.setattr(model_repository, "get_db", lambda: {model_repository.INSTANCE_COLLECTION: collection})
    body = models.DefaultChatModelPayload(reasoning={"preset": "Qwen3.8 Flash / Max", "level": "medium"})
    assert asyncio.run(models.make_default_model_instance(str(target), {"main_id": "tenant"}, body))["success"]
    query, update = collection.update_one.call_args.args
    assert query == {"main_id": "tenant", "_id": target, "status": "active", "capabilities": "chat"}
    assert update["$set"]["reasoning"]["body"] == {"reasoning_effort": "medium"}
    assert update["$set"]["is_default"] is True
    assert collection.update_many.call_args.args[0] == {"main_id": "tenant", "_id": {"$ne": target}, "is_default": True}


@pytest.mark.parametrize("patch", [{"status": "disabled"}, {"capabilities": ["embedding"]}, {"group_id": "disabled"}])
def test_unavailable_default_rejected(monkeypatch, patch):
    instance = {"status": "active", "capabilities": ["chat"], **patch}
    monkeypatch.setattr(models, "find_instance_by_id", AsyncMock(return_value=instance))
    monkeypatch.setattr(models, "find_group", AsyncMock(return_value={"status": "disabled"}))
    save = AsyncMock()
    monkeypatch.setattr(models, "set_default_instance", save)
    with pytest.raises(HTTPException) as error:
        asyncio.run(models.make_default_model_instance(str(ObjectId()), {"main_id": "tenant"}))
    assert error.value.status_code == 400
    save.assert_not_called()


def test_balanced_effort_is_supported():
    levels = {item["preset"]: item["balanced"] for item in catalog()}
    assert levels["Qwen3.8 Flash / Max"] == levels["Doubao Seed 2.0 Pro"] == "medium"
    assert levels["DeepSeek V4"] == levels["GLM-5.3 / 5.4"] == levels["Qwen4 Max"] == "high"
    assert not levels["thinking.type"]
    assert all(not item["balanced"] or item["balanced"] in item["levels"] for item in catalog())
