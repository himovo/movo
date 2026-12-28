import pytest
from pydantic import ValidationError

from app.api.chat_turn_input import ChatRequest, Message


@pytest.mark.parametrize("extension", ["svg", "png", "docx", "pdf", "xlsx", "pptx", "zip"])
@pytest.mark.parametrize("field", ["images", "documents"])
def test_generated_files_do_not_become_uploads(extension, field):
    name = f"result.{extension}"
    history = [
        {"role": "user", "content": "create", "knowledge_references": [{"legacy": True}]},
        {"role": "assistant", "content": "done", field: [{"filename": name, "relative_path": name}]},
    ]
    latest = {"role": "user", "content": "continue"}
    request = ChatRequest(messages=[*history, latest], output_spec={"task_id": "existing"})
    assert request.messages == [Message(**latest)]
    assert request.output_spec == {"task_id": "existing"}
    assert history[1][field][0]["relative_path"] == name


def test_only_current_turn_keeps_nested_uploads_and_references():
    attachment = {"filename": "a.txt", "relative_path": "root/sub/a.txt", "object_path": "owned/a"}
    reference = {"scope": "personal", "kind": "document", "source_id": "doc"}
    current = Message(role="user", content="read", documents=[attachment], knowledge_references=[reference])
    request = ChatRequest(messages=[Message(role="user", content="old"), current, Message(role="assistant", content="")])
    assert request.messages == [current]


@pytest.mark.parametrize("invalid", [
    {"documents": [{"filename": "a.txt", "relative_path": "../a.txt"}]},
    {"images": [{"filename": "a.png", "relative_path": "a.png"}]},
    {"knowledge_references": [{"legacy": True}]},
    {"content": None},
])
def test_invalid_current_input_never_falls_back_to_an_old_turn(invalid):
    with pytest.raises(ValidationError):
        ChatRequest(messages=[{"role": "user", "content": "old"}, {"role": "user", "content": "new", **invalid}])
