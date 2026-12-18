import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
import pytest
from fastapi import HTTPException
from app.api.endpoints import projects


def test_removal_is_account_scoped_and_keeps_a_durable_tombstone(monkeypatch):
    collection = SimpleNamespace(update_one=AsyncMock())
    monkeypatch.setattr(projects, '_identity', AsyncMock(return_value=('tenant-a', 'user-a')))
    monkeypatch.setattr(projects, 'get_db', lambda: SimpleNamespace(desktop_projects=collection))
    response = asyncio.run(projects.remove_desktop_project('workspace-a', 'Bearer test'))
    query, update = collection.update_one.call_args.args
    assert query == {'main_id': 'tenant-a', 'user_id': 'user-a', 'workspace_id': 'workspace-a'}
    assert update['$set']['removed'] is True
    assert collection.update_one.call_args.kwargs['upsert'] is True
    assert response.data == {'removed': True}
    assert projects._serialize_project({'workspace_id': 'workspace-a', 'title': 'Original title', 'removed': True})['removed'] is True


def test_readding_a_project_restores_the_binding(monkeypatch):
    collection = SimpleNamespace(update_one=AsyncMock(), find_one=AsyncMock(return_value=None))
    monkeypatch.setattr(projects, '_identity', AsyncMock(return_value=('tenant-a', 'user-a')))
    monkeypatch.setattr(projects, 'get_db', lambda: SimpleNamespace(desktop_projects=collection))
    asyncio.run(projects.create_desktop_project(projects.DesktopProjectCreate(workspace_id='workspace-a', title='Original title'), 'Bearer test'))
    assert collection.update_one.call_args.args[1]['$set']['removed'] is False


def test_removal_requires_authentication(monkeypatch):
    monkeypatch.setattr(projects, '_identity', AsyncMock(side_effect=HTTPException(401, 'invalid_token')))
    with pytest.raises(HTTPException) as error:
        asyncio.run(projects.remove_desktop_project('workspace-a', None))
    assert error.value.status_code == 401
