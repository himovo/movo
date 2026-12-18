from __future__ import annotations

import asyncio
from dataclasses import dataclass

from fastapi import HTTPException
import pytest

import app.api.endpoints.dsh_chat as dsh_chat_module
from app.api.endpoints.dsh_chat import DesktopRuntimeProfileRequest, desktop_runtime_profile
from app.governance.position_policy import EffectiveEmployeePolicy


def test_runtime_profile_allows_browser_only_role_for_native_preset_and_blocks_code_workspace(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _BrowserOnlyResolver:
        async def resolve(self, tenant_id: str, user_id: str) -> EffectiveEmployeePolicy:
            return EffectiveEmployeePolicy(
                tenant_id=tenant_id,
                user_id=user_id,
                capabilities={"browser_automation": True, "code_generation": False},
            )

    @dataclass
    class _Prepared:
        profile_version: str = "rp-browser-1"
        model_instance_id: str = "model-1"
        model_profile: dict = None  # type: ignore[assignment]

    class _Bootstrap:
        async def prepare(self, **kwargs):
            return _Prepared(model_profile={"local": kwargs["local_workspace"]})

    async def _fake_identity(_auth):
        return ("tenant-a", "user-a", {"_id": "user-a"})

    async def _noop(*args, **kwargs):
        return None

    monkeypatch.setattr(dsh_chat_module, "MongoEmployeePolicyResolver", _BrowserOnlyResolver)
    monkeypatch.setattr(dsh_chat_module, "_identity", _fake_identity)
    monkeypatch.setattr(dsh_chat_module, "record_position_policy_event", _noop)
    monkeypatch.setattr(dsh_chat_module, "assert_quota_available", _noop)
    monkeypatch.setattr(
        dsh_chat_module.dsh_runtime_application, "require_desktop_bootstrap", lambda: _Bootstrap()
    )

    resp = asyncio.run(
        desktop_runtime_profile(
            DesktopRuntimeProfileRequest(localWorkspace=False),
            authorization="Bearer t",
            accept_language="zh-CN",
        )
    )
    assert resp.code == 0 and resp.data["profile_version"] == "rp-browser-1"

    with pytest.raises(HTTPException) as exc:
        asyncio.run(
            desktop_runtime_profile(
                DesktopRuntimeProfileRequest(localWorkspace=True),
                authorization="Bearer t",
                accept_language="zh-CN",
            )
        )
    assert exc.value.status_code == 403


def test_runtime_profile_transient_dependency_failure_is_503(monkeypatch):
    from unittest.mock import AsyncMock
    from app.enterprise_capabilities.availability.errors import ProfileDependencyUnavailable
    async def identity(_auth):
        return ('tenant', 'user', {})
    monkeypatch.setattr(dsh_chat_module, '_identity', identity)
    for name in ['_require_desktop_preset_capability', 'record_position_policy_event', 'assert_quota_available']:
        monkeypatch.setattr(dsh_chat_module, name, AsyncMock())
    bootstrap = type('Bootstrap', (), {'prepare': AsyncMock(side_effect=ProfileDependencyUnavailable('search'))})()
    monkeypatch.setattr(dsh_chat_module.dsh_runtime_application, 'require_desktop_bootstrap', lambda: bootstrap)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(desktop_runtime_profile(DesktopRuntimeProfileRequest(localWorkspace=False), authorization='Bearer test'))
    assert exc.value.status_code == 503
    assert exc.value.detail['code'] == 'runtime_profile_dependency_unavailable'
    assert exc.value.headers == {'Retry-After': '5'}
