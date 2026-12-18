"""Fetch graph candidates from the internal parser and hydrate authorized evidence."""

import httpx
import json
from app.knowledge.retrieval.retrieval_client import knowledge_retrieval_client
from app.core.db import get_db
from .source_evidence import SourceResolver


async def search_graph(*, query: str, resolver: SourceResolver) -> dict:
    client = knowledge_retrieval_client
    document_ids = resolver.document_ids
    if document_ids is None and resolver.directories:
        document_ids = {str(doc['_id']) async for doc in get_db().knowledge_documents.find({
            'main_id': resolver.tenant_id, 'deleted_at': None,
            'knowledge_base_id': {'$in': resolver.directories},
            '$or': [{'scope': 'organization'}, {'scope': {'$exists': False}}],
        }, {'_id': 1})}
    async with httpx.AsyncClient(timeout=15) as transport:
        response = await transport.post(f'{client.base_url}/api/retrieval/graph',
            json={'query': query, 'mainId': resolver.tenant_id, 'userId': resolver.user_id,
                  'filters': {'documentIds': sorted(document_ids)} if document_ids is not None else {}},
            headers={'Authorization': f'Bearer {client.service_token}'})
        response.raise_for_status()
        data = response.json()
    if data.get('status') == 'disabled':
        return {'status': 'disabled', 'items': [], 'relations': []}
    items, relations = [], []
    for relation in data.get('relations', [])[:100]:
        from app.product.derived_knowledge import allowed
        if not all([await allowed(resolver.tenant_id, resolver.user_id, kind, str(identity))
            for kind, identity in [('graph_node', relation['sourceId']), ('graph_node', relation['targetId']),
                                   ('graph_relation', json.dumps([relation['sourceId'], relation['type'], relation['targetId']],
                                                                ensure_ascii=False, separators=(',', ':')))]]):
            continue
        hidden = await get_db().knowledge_graph_hidden_relations.find_one({
            'main_id': resolver.tenant_id, 'source': relation['sourceId'],
            'target': relation['targetId'], 'type': relation['type'], 'hidden': True})
        if hidden or not str(relation.get('quote') or '').strip():
            continue
        passage = await resolver.passage(str(relation.get('documentId') or ''),
            str(relation.get('chunkId') or ''), str(relation.get('generationId') or ''),
            'graph', str(relation.get('quote') or ''))
        if not passage:
            continue
        state_evidence = relation.get('stateEvidence') or {}
        state_passages = []
        if state_evidence:
            for chunk_id in state_evidence.get('chunkIds') or []:
                support = await resolver.passage(str(relation['documentId']), str(chunk_id),
                    str(relation.get('generationId') or ''), 'graph', str(state_evidence.get('quote') or ''))
                if support:
                    state_passages.append(support)
            if not state_passages:
                continue
            relation['stateEvidence'] = {**state_evidence, 'sourceRefs': [f"{row['documentId']}:{row['chunkId']}" for row in state_passages]}
        qualifiers = []
        qualifier_passages = []
        for qualifier in relation.get('qualifiers') or []:
            supported = []
            for chunk_id in qualifier.get('chunkIds') or []:
                support = await resolver.passage(str(relation['documentId']), str(chunk_id),
                    str(relation.get('generationId') or ''), 'graph', str(qualifier.get('quote') or ''))
                if support:
                    supported.append(support)
            if supported:
                qualifiers.append({**qualifier, 'sourceRefs': [f"{row['documentId']}:{row['chunkId']}" for row in supported]})
                qualifier_passages.extend(supported)
        relation['qualifiers'] = qualifiers
        passage['relations'] = [relation]
        items.append(passage)
        items.extend(state_passages)
        items.extend(qualifier_passages)
        relations.append(relation)
        if len(items) >= 12:
            break
    return {'items': items, 'relations': relations, 'truncated': len(data.get('relations', [])) >= 100 or len(relations) < len(data.get('relations', []))}
