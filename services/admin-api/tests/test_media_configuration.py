import pytest
from fastapi import HTTPException
from app.services.media_configuration import media_settings


def test_rates_and_protocol():
    body = {"video": {"protocol": "custom"}, "videoRate": {"unit": "second", "output": 0.7},
            "imageRate": {"unit": "image", "currency": "USD", "output": 0.2}}
    assert media_settings(body, ["chat"]) == {}
    config = media_settings(body, ["video_generation", "image_generation"])
    assert config["video"]["query"] == "/videos/{task_id}"
    assert config["imageRate"]["currency"] == "USD"
    assert config["videoRate"]["output"] == 0.7


@pytest.mark.parametrize("key,value", [
    ("video", {"protocol": "custom", "submit": "https://other.test"}),
    ("video", {"protocol": "custom", "query": "/no-id"}),
    ("video", {"protocol": "dashscope", "duration": 100}),
    ("video", {"protocol": "custom", "extra": "[]"}),
    ("imageRate", {"unit": "second"}), ("videoRate", {"unit": "second", "input": -1}),
    ("videoRate", {"unit": "second", "tiers": [{"resolution": "4k"}, {"resolution": "4K"}]}),
])
def test_reject_invalid_media(key, value):
    with pytest.raises(HTTPException):
        media_settings({"video": {"protocol": "openai"}, key: value}, ["image_generation", "video_generation"])


def test_video_save_retry_is_scoped_to_admin_and_tenant(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from app.api.routes import media_models

    update = AsyncMock(return_value=SimpleNamespace(matched_count=1))
    monkeypatch.setattr(media_models, "get_db", lambda: SimpleNamespace(video_tasks=SimpleNamespace(update_one=update)))
    user = {"_id": "owner", "main_id": "tenant"}
    assert asyncio.run(media_models.retry_test_save("task", user)) == {"status": "saving"}
    query, change = update.await_args.args
    assert query["main_id"] == "tenant" and query["admin"] == "owner"
    assert query["_id"] == "task" and query["status"] == "save_failed"
    assert change["$set"]["status"] == "saving"
    update.return_value = SimpleNamespace(matched_count=0)
    with pytest.raises(HTTPException) as error:
        asyncio.run(media_models.retry_test_save("task", user))
    assert error.value.status_code == 409


def test_source_video_settings_are_opt_in_and_protocol_scoped():
    def parse(**options):
        return media_settings({"video": options}, ["video_generation"])["video"]

    assert parse(protocol="dashscope")["operations"] == []
    modes = ["edit", "reference", "extend"]
    assert parse(protocol="dashscope", operations=modes, temporaryUpload=True)["operations"] == modes
    assert parse(protocol="custom", operations=["edit"], videoField="input.video")["videoField"] == "input.video"
    for config in (dict(protocol="openai", operations=modes), dict(protocol="custom", operations=modes, temporaryUpload=True),
                   dict(protocol="custom", operations=modes, operationField="video_url"),
                   dict(protocol="custom", operations=modes, videoField="prompt.url"),
                   dict(protocol="dashscope", operations=["invalid"])):
        with pytest.raises(HTTPException):
            parse(**config)
