import asyncio
import io
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import UploadFile
from pydantic import ValidationError
from starlette.datastructures import Headers

from app.api.chat_attachments import Attachment, folder_prompt
from app.api.endpoints import dsh_chat
from app.api.endpoints.sessions import MessageIn
from app.dsh_runtime import personal_inputs
from app.dsh_runtime.chat_service import DshChatService
from app.utils.oss_uploader import ObjectStorageClient


@pytest.mark.parametrize("path", [
    "report.txt", "/root/report.txt", "../report.txt", "a/../report.txt",
    "C:/root/report.txt", "a\\b/report.txt", ".hidden/report.txt", "dir//report.txt",
    "a/other.txt", "dir/\n/report.txt", "a/" * 65 + "report.txt", "a" * 1025 + "/report.txt",
])
def test_reject_invalid_labels(path):
    with pytest.raises(ValidationError):
        Attachment(filename="report.txt", relative_path=path)


def test_legacy_attachment_no_folder():
    item = Attachment(filename="report.txt", object_path="u/old/report.txt").model_dump()
    assert folder_prompt({"documents": [item]}) == ""
    assert "relative_path" not in DshChatService._safe_attachments([item])[0]


def test_same_name_upload_history_staging_and_model_index(tmp_path, monkeypatch):
    storage = ObjectStorageClient.__new__(ObjectStorageClient)
    storage.storage_backend = "local"
    storage.local_storage_path = tmp_path / "storage"
    storage.sign_url = lambda key: "signed/" + key
    storage.generate_object_path = lambda owner, filename: f"{owner}/same-second/{filename}"
    monkeypatch.setattr(dsh_chat, "_identity", AsyncMock(return_value=("tenant", "user", {})))
    monkeypatch.setattr(dsh_chat, "get_db", lambda: SimpleNamespace(chat_uploads=AsyncMock()))
    monkeypatch.setattr(dsh_chat, "AliyunOSSUploader", lambda: storage)
    monkeypatch.setattr(personal_inputs, "AliyunOSSUploader", lambda: storage)
    monkeypatch.setenv("MOVO_SANDBOX_WORKSPACE_ROOT", str(tmp_path))
    docs, images = [], []
    for area in ("North", "South"):
        for target, endpoint, name, media in (
            (docs, dsh_chat.upload_chat_document, "report.txt", "text/plain"),
            (images, dsh_chat.upload_chat_image, "photo.png", "image/png"),
        ):
            upload = UploadFile(io.BytesIO(area.encode()), filename=name, headers=Headers({"content-type": media}))
            result = asyncio.run(endpoint(file=upload, authorization="test"))
            target.append({**result.data, "relative_path": f"Root/{area}/{name}"})
    user = dsh_chat.Message(role="user", content="compare", images=images, documents=docs)
    row = MessageIn(**user.model_dump()).model_dump()
    assert [doc["relative_path"] for doc in row["documents"]] == [doc["relative_path"] for doc in docs]
    items = DshChatService._safe_attachments(row["documents"] + row["images"])
    assert len({item["object_path"] for item in items}) == 4
    assert [storage.read_bytes(item["object_path"]) for item in items] == [b"North", b"South"] * 2
    staged = personal_inputs._stage({"tenant_id": "tenant", "user_id": "user", "conversation_id": "chat"}, "turn", items)
    index = folder_prompt({"documents": staged[:2], "images": staged[2:]})
    records = json.loads(index.splitlines()[-1])
    assert [entry["index"] for entry in records] == [1, 2, 1, 2]
    for record, original in zip(records, docs + images):
        assert record["relative_path"] == original["relative_path"]
        assert record["local_path"].startswith("/job/home/")
        assert "Root/" not in record["local_path"]
    assert "signed/" not in index


def test_desktop_history_only_contains_relative_labels():
    request = dsh_chat.DesktopTurnStartRequest(
        device_id="test", message_id="msg", text="compare",
        local_files=[{"name": "Root/A/report.txt", "size": 7}],
    )
    assert request.local_files[0].history_document() == {
        "filename": "report.txt", "relative_path": "Root/A/report.txt", "local_only": True,
        "type": "generic", "size": 7, "url": "",
    }
    for invalid in ("/Users/owner/report.txt", "C:\\Users\\owner\\report.txt", "../report.txt"):
        with pytest.raises(ValidationError):
            dsh_chat.LocalFile(name=invalid, size=1)


def test_folder_paths_survive_session_reload(real_mongo_db, monkeypatch):
    from bson import ObjectId
    from app.api.endpoints import sessions
    from app.dsh_runtime.conversation import ConversationRepository

    owner = str(ObjectId())
    harness = real_mongo_db
    repository = ConversationRepository(harness.db)
    session = harness.run(repository.create(tenant_id="tenant", user_id=owner, title="Folders"))
    sid = str(session["_id"])
    docs = [Attachment(filename="report.txt", object_path=f"{owner}/{area}/report.txt",
                       relative_path=f"Root/{area}/report.txt").model_dump() for area in ("North", "South")]
    harness.run(repository.append_message(
        tenant_id="tenant", user_id=owner, conversation_id=sid, role="user",
        content="compare", message_id="user-test", documents=docs,
    ))
    monkeypatch.setattr(sessions, "get_db", lambda: harness.db)
    monkeypatch.setattr(sessions, "_resolve_session_user", AsyncMock(return_value={
        "user": {"_id": owner}, "main_id": "tenant",
    }))
    response = harness.run(sessions.get_session(
        sid, user_id=owner, main_id="tenant", main_id_snake=None,
        include_context_summary=False, authorization=None,
    ))
    row = response.data["messages"][0]
    assert row["content"] == "compare"
    assert row["documents"] == docs
