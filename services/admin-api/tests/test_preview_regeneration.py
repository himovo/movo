"""Regeneration preserves readable old previews and writes isolated new artifacts."""
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import AsyncMock
import json
import pytest
from fastapi import HTTPException
from app.api.routes import knowledge_documents as routes

@pytest.fixture
def anyio_backend():return 'asyncio'


def test_regeneration_uses_distinct_output_keys(monkeypatch):
    payloads=[]
    monkeypatch.setattr(routes.settings,'document_processing_base_url','http://processor.local')
    def request(value,timeout):
        payloads.append(json.loads(value.data))
        return nullcontext(SimpleNamespace(read=lambda:b'{"jobId":"job"}'))
    monkeypatch.setattr(routes.urllib.request,'urlopen',request)
    document={'_id':'document','main_id':'tenant','storage_key':'original.docx','preview_key':'previous.pdf'}
    routes._request_preview_conversion(document);routes._request_preview_conversion(document)
    assert payloads[0]['target']['storageKey']!=payloads[1]['target']['storageKey']
    assert all(row['source']['storageKey']=='original.docx' and row['target']['storageKey']!='previous.pdf' for row in payloads)


@pytest.mark.anyio
@pytest.mark.parametrize('status',['queued','running','failed'])
async def test_previous_preview_stays_readable_during_regeneration(monkeypatch,status):
    document={'file_ext':'docx','storage_key':'original.docx','preview_key':'previous.pdf',
        'preview_status':status,'preview_mime_type':'application/pdf','name':'document.docx'}
    monkeypatch.setattr(routes,'_find_document_or_404',AsyncMock(return_value=document))
    monkeypatch.setattr(routes,'get_storage_service',lambda _:object())
    monkeypatch.setattr(routes,'preview_response',lambda **args:args)
    result=await routes.get_document_preview('document',SimpleNamespace(headers={}),{'main_id':'tenant'})
    assert result['storage_key']=='previous.pdf'


@pytest.mark.anyio
async def test_first_preview_still_reports_not_ready(monkeypatch):
    monkeypatch.setattr(routes,'_find_document_or_404',AsyncMock(return_value={'file_ext':'docx','preview_status':'queued','preview_key':''}))
    monkeypatch.setattr(routes,'get_storage_service',lambda _:object())
    with pytest.raises(HTTPException) as result:
        await routes.get_document_preview('document',SimpleNamespace(headers={}),{'main_id':'tenant'})
    assert result.value.status_code==409
