"""Check the public MOVO routes, including FastAPI header and upload parsing."""

from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.api.endpoints import dsh_chat, dsh_plugins
from app.api.principal import ApiPrincipal, require_api_principal


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(dsh_chat.router)
    app.include_router(dsh_plugins.router)
    app.dependency_overrides[require_api_principal] = lambda: ApiPrincipal(
        kind="end_user", main_id="tenant", user_id="member",
    )
    return TestClient(app)


@pytest.mark.parametrize("preference,code,status", [
    (None, "automation_pending", 409),
    ("accepted", "automation_pending", 202),
    ("accepted", "session_already_running", 409),
    ("accepted", "automation_failed", 409),
])
def test_chat_negotiation(client, monkeypatch, preference, code, status):
    detail = {"code": code, "instanceId": "approval", "conversationId": "chat"}
    start = AsyncMock(side_effect=HTTPException(409, detail))
    monkeypatch.setattr(dsh_chat, "_start_chat_completions", start)
    response = client.post("/chat/completions", json={"messages": [{"role": "user", "content": "hi"}]},
                           headers={"X-Approval-Response": preference} if preference else {})
    assert response.status_code == status
    assert response.json()["detail"] == detail
    start.assert_awaited_once()
