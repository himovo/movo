import asyncio
from io import BytesIO
from unittest.mock import AsyncMock

from starlette.datastructures import UploadFile

from app.api.routes import personal_knowledge_internal as routes


def test_personal_upload_does_not_inherit_enterprise_version_form_default(monkeypatch):
    upload = AsyncMock(return_value={"id": "personal-document", "status": "pending_parse"})
    monkeypatch.setattr(routes, "upload_document", upload)
    monkeypatch.setattr(routes, "_require_service", lambda token: None)

    result = asyncio.run(routes.upload_personal_document(
        file=UploadFile(BytesIO(b"# Personal knowledge"), filename="personal.md"),
        mainId="qa-tenant", ownerUserId="qa-owner", resourceId="qa-resource",
        name="Personal knowledge", description="", tags="", replaceExisting=False,
        service_token="qa-service",
    ))

    arguments = upload.call_args.kwargs
    assert arguments["versionOf"] == ""
    assert arguments["documentScope"] == "personal"
    assert arguments["ownerUserId"] == "qa-owner"
    assert arguments["resourceId"] == "qa-resource"
    assert result["data"]["id"] == "personal-document"
