import pytest
from fastapi import HTTPException

from app.services.token_audit import attachments, permissions, require, safe_text, visible_summary


def test_capabilities_default_and_restricted():
    assert not permissions({})["preview"]
    assert not permissions({"token_audit_grants": ["statistics", "download"]})["download"]
    with pytest.raises(HTTPException):
        permissions({"token_audit_grants": []})
    access = permissions({"token_audit_grants": ["statistics"]})
    with pytest.raises(HTTPException):
        require(access, "calls")
    assert visible_summary({"costsByCurrency": {}, "unpricedCalls": 1, "totalTokens": 20}, access) == {"totalTokens": 20}


def test_attachment_projection_and_links():
    doc = {"filename": "dir/report.pdf", "url": "https://secret", "object_path": "private",
           "signed_url": "https://secret?signature=abc", "size": 2048}
    files = attachments({"role": "assistant", "documents": [doc, doc, {"visibility": "internal"}],
                         "images": [{"url": "https://secret"}]})
    assert files == [{"name": "", "kind": "image", "size": None},
                     {"name": "report.pdf", "kind": "pdf", "size": 2048}]
    assert "secret" not in safe_text("![photo](https://secret) [doc](sandbox:/secret) https://secret?a=2")


def test_execution_grant_cannot_access_content():
    rights = permissions({"token_audit_grants": ["statistics", "execution", "calls"]})
    with pytest.raises(HTTPException):
        require(rights, "content")
