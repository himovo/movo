"""Selected files and nested directories constrain every retrieval branch."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
import pytest
from app.enterprise_capabilities.knowledge import search_scope


def test_directory_scope_expands_all_authorized_pages(monkeypatch):
    monkeypatch.setattr(search_scope, 'prepare_lookup', AsyncMock(return_value={}))
    pages = AsyncMock(side_effect=[{'items':[{'kind':'document','scope':'organization','source_id':'a'}], 'next_cursor':60},
                                  {'items':[{'kind':'document','scope':'organization','source_id':'b'}], 'next_cursor':None}])
    monkeypatch.setattr(search_scope, 'search_documents', pages)
    async def resolve(**kwargs): return {'_id':kwargs['source_id']}
    monkeypatch.setattr(search_scope, '_resolve_document', resolve)
    context = SimpleNamespace(tenant_id='tenant', user_id='user', turn_context={'knowledge_references':[
        {'kind':'directory','scope':'organization','source_id':'parent'}]})
    assert asyncio.run(search_scope.selected_documents(context)) == {'a','b'}
    assert pages.call_args.kwargs['include_descendants'] is True


def test_changed_explicit_document_fails_closed(monkeypatch):
    monkeypatch.setattr(search_scope, '_resolve_document', AsyncMock(return_value={'_id':'new', 'checksum':'changed'}))
    context = SimpleNamespace(tenant_id='tenant',user_id='user',turn_context={'knowledge_references':[
        {'kind':'document','scope':'organization','source_id':'doc','document_id':'old'}]})
    with pytest.raises(LookupError):
        asyncio.run(search_scope.selected_documents(context))
