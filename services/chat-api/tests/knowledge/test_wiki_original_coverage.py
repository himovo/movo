import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.enterprise_capabilities.knowledge import wiki_retrieval


def test_wiki_resolves_all_declared_chunks_beyond_six(monkeypatch):
    page = {'id': 'topic', 'body': 'Topic overview', 'sources': [
        {'documentId': 'doc', 'generationId': 'v1', 'chunkIds': [f'c{i}' for i in range(12)]},
    ]}
    monkeypatch.setattr(wiki_retrieval, 'search_wiki', AsyncMock(return_value=[page]))

    async def passage(document, chunk, generation, channel):
        return {'documentId': document, 'chunkId': chunk, 'generationId': generation, 'matchedBy': [channel]}

    resolver = SimpleNamespace(tenant_id='tenant', user_id='user', directories=[], document_ids=None, passage=passage)
    result = asyncio.run(wiki_retrieval.retrieve_wiki(query='topic', resolver=resolver))
    assert len(result['items']) == 12
    assert result['pages'][0]['sourcesComplete']
    assert result['pages'][0]['sourceRefs'][-1] == 'doc:c11'
