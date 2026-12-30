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


@pytest.mark.parametrize("route", ["install", "upload"])
@pytest.mark.parametrize("code,status", [
    ("automation_pending", 202),
    ("automation_completed", 200),
    ("automation_failed", 409),
])
def test_plugin_approval(client, monkeypatch, route, code, status):
    detail = {"code": code, "instanceId": "approval"}
    guard = AsyncMock(side_effect=HTTPException(409, detail))
    monkeypatch.setattr(dsh_plugins, "_require_personal_execution", AsyncMock())
    monkeypatch.setattr(dsh_plugins, "guard_operation", guard)
    monkeypatch.setattr(dsh_plugins, "DshPluginInstaller", lambda: pytest.fail("unexpected install"))
    monkeypatch.setattr(dsh_plugins, "save_archive", AsyncMock(side_effect=AssertionError))
    payload = ({"json": {"spec": "sample@1.0.0"}} if route == "install" else
               {"files": {"file": ("sample.tgz", bytes([31, 139, 0]))}})
    response = client.post("/dsh-plugins/personal/" + route, **payload)
    assert response.status_code == status
    guard.assert_awaited_once()
    if status == 409:
        assert response.json()["detail"] == detail
    else:
        assert response.json()["data"]["status"] == ("pending_approval" if status == 202 else "already_installed")
