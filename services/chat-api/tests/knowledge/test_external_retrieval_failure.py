"""External service outages remain distinct from empty knowledge retrieval."""
import asyncio
from unittest.mock import AsyncMock
import httpx
from app.enterprise_capabilities.runtime import adapters, CapabilityExecutionContext


def test_external_connection_failure_returns_availability_without_local_fallback(monkeypatch):
    monkeypatch.setattr(adapters, 'get_knowledge_source', AsyncMock(return_value={'mode':'external'}))
    monkeypatch.setattr(adapters, 'search_external_knowledge', AsyncMock(side_effect=httpx.ConnectError('connection failed')))
    context = CapabilityExecutionContext(tenant_id='tenant', user_id='user', conversation_id='c',
        kernel_session_id='s', profile_version='p', action_id='a', turn_context={'language':'en'})
    result = asyncio.run(adapters.knowledge_search({'query':'question'}, context))
    assert result['success'] is True
    assert result['retrieval_status'] == 'service_unavailable'
    assert result['retrieval_mode'] == 'external'
    assert result['total'] is None and not result['evidence_available']
    assert 'cannot be reached' in result['message']
