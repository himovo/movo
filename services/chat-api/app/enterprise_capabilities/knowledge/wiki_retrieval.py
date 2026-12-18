"""Wiki discovery with original-passage evidence, independent of generation."""

from .wiki_reader import search_wiki
from .source_evidence import SourceResolver


async def retrieve_wiki(*, query: str, resolver: SourceResolver) -> dict:
    pages = await search_wiki(tenant_id=resolver.tenant_id, user_id=resolver.user_id,
        query=query, knowledge_base_ids=resolver.directories, limit=5, document_ids=resolver.document_ids)
    items, supported_pages = [], []
    for page in pages:
        page_items = []
        expected = sum(len(source.get('chunkIds', [])) for source in page.get('sources', []))
        for source in page.get('sources', []):
            for chunk_id in source.get('chunkIds', [])[:60]:
                passage = await resolver.passage(str(source['documentId']), str(chunk_id),
                    str(source.get('generationId') or ''), 'wiki')
                if passage:
                    page_items.append(passage)
        if page_items:
            page['sourcesComplete'] = len(page_items) == expected
            page['sourceRefs'] = [f"{item['documentId']}:{item['chunkId']}" for item in page_items]
            supported_pages.append(page)
            items.extend(page_items)
    return {'items': items, 'pages': supported_pages}
