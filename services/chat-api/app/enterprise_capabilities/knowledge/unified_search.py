"""Parallel original, Wiki and graph retrieval with original-source citations."""

import asyncio
import logging
from time import time
from urllib.parse import quote
from app.core.db import get_db
from app.knowledge.retrieval.retrieval_client import knowledge_retrieval_client
from .search_scope import selected_documents
from .model_evidence import evidence_reference, model_passage, model_relations, within_token_budget
from .usage_tracking import attach_usage_targets
from .source_evidence import SourceResolver
from .wiki_retrieval import retrieve_wiki
from .graph_reader import search_graph
from .unified_evidence import fuse_evidence
from .search_locales import branch_message
from .derived_support import supported_wiki_pages, supported_graph_relations

logger = logging.getLogger(__name__)


async def original_search(query, resolver, top_n, rerank):
    result = await knowledge_retrieval_client.search(query=query, main_id=resolver.tenant_id,
        user_id=resolver.user_id, knowledge_base_ids=resolver.directories, top_n=top_n,
        rerank=rerank, document_ids=sorted(resolver.document_ids) if resolver.document_ids is not None else None)
    items = []
    for row in result.items:
        doc = await resolver.document(row.documentId, organization_only=False)
        if not doc:
            continue
        generation = str(doc.get('active_generation_id') or '')
        original_ids = [str(value) for value in row.sourceChunkIds if value][:6]
        passages = []
        for chunk_id in original_ids:
            passage = await resolver.passage(row.documentId, chunk_id, generation, 'original')
            if passage:
                passages.append(passage)
        if not passages:
            passage = await resolver.passage(row.documentId, row.chunkId, generation, 'original')
            if passage:
                passages.append(passage)
        for passage in passages:
            passage['matchedBy'] = list(dict.fromkeys(['original', *row.matchedBy]))
            items.append(passage)
    return {'items': items, 'mode': result.retrievalMode}


def evidence_bundle(query, items, language):
    sources = []
    for item in items:
        anchor = {**dict((item.get('metadata') or {}).get('sourceAnchor') or {}),
                  'documentId': item['documentId'], 'chunkId': item['chunkId'],
                  'generationId': item['generationId'], 'chunkStage': item['chunkStage'],
                  'pageNo': item.get('pageNo')}
        reference = item.get('model_reference') or item['citation_ref']
        sources.append({'id': reference, 'citation_id': reference,
            'title': item['metadata'].get('document_title') or item['documentId'],
            'source_type': 'document', 'source_name': item['metadata'].get('document_title') or '',
            'document_id': item['documentId'], 'chunk_id': item['chunkId'],
            'content': item['text'], 'snippet': item.get('quote') or item['text'][:500],
            'page_no': item.get('pageNo'), 'source_chunk_ids': item.get('sourceChunkIds') or [],
            'source_anchor': anchor, 'content_type': item.get('contentType') or 'text',
            'metadata': {'retrieval_channels': item['matchedBy'], 'generation_id': item['generationId'], 'usage_targets': item.get('usageTargets', [])}})
    return {'summary': query, 'language': language, 'sources': sources, 'tools_used': ['knowledge_search'],
            'results': [{'tool': 'knowledge_search', 'title': source['title'], 'content': source['content'],
                         'summary': source['snippet'], 'meta': {'document_id': source['document_id'],
                         'chunk_id': source['chunk_id'], 'source_anchor': source['source_anchor'],
                         'citation_id': source['citation_id'],
                         'retrieval_channels': source['metadata']['retrieval_channels'],
                         'usage_targets': source['metadata']['usage_targets'],
                         'provenance': 'unified_knowledge_retrieval'}} for source in sources],
            'confirmed_facts': [], 'open_questions': []}


async def unified_search(arguments, context):
    query = str(arguments.get('query') or '').strip()
    language = str(context.turn_context.get('language') or 'zh')
    config = (await get_db().knowledge_document_settings.find_one({'main_id': context.tenant_id, 'kind': 'knowledge'}) or {}).get('config') or {}
    retrieval = config.get('retrieval') or {}
    directories = [str(item) for item in context.turn_context.get('knowledge_base_ids', []) if str(item)]
    resolver = SourceResolver(context.tenant_id, context.user_id, directories, await selected_documents(context))
    top_n = max(1, min(20, int(arguments.get('top_n') or 8)))
    wiki_read = query.startswith('wiki:')
    graph_read = query.startswith('graph:')
    actual_query = query[6:].strip() if graph_read else query
    enabled = {'original': not (wiki_read or graph_read),
               'wiki': bool(retrieval.get('wikiEnabled', False)) and not graph_read,
               'graph': bool(retrieval.get('graphEnabled', False)) and not wiki_read}
    factories = {'original': lambda: original_search(actual_query, resolver, top_n, arguments.get('rerank')),
                 'wiki': lambda: retrieve_wiki(query=actual_query, resolver=resolver),
                 'graph': lambda: search_graph(query=actual_query, resolver=resolver)}

    async def run(channel):
        start = time()
        result = {'items': []}
        status = 'disabled'
        if enabled[channel]:
            try:
                result = await asyncio.wait_for(factories[channel](), timeout=25 if channel == 'original' else 15)
                status = 'disabled' if result.get('status') == 'disabled' else 'completed' if result.get('items') else 'empty'
            except asyncio.TimeoutError:
                status = 'timeout'
            except Exception as exc:
                logger.warning("Knowledge retrieval failed: channel=%s error=%s", channel, type(exc).__name__)
                status = 'failed'
        result.update(status=status, durationMs=round((time() - start) * 1000))
        label = branch_message(channel, status, len(result.get('items', [])), language)
        try:
            await context.publish_progress({'v': 3, 'event_id': f'{context.action_id}:retrieval:{channel}',
                'type': 'item.completed', 'item_kind': 'commentary', 'item_id': f'{context.action_id}:{channel}',
                'parent_item_id': context.action_id, 'revision': 1, 'ts': int(time() * 1000),
                'payload': {'text': label, 'source': 'knowledge_retrieval', 'reason': f'retrieval_{channel}'}})
        except Exception:
            logger.warning("Knowledge retrieval progress delivery failed: channel=%s", channel)
        return channel, result

    branches = dict(await asyncio.gather(*(run(channel) for channel in factories)))
    token_budget = min(12000, max(1000, int((config.get('context') or {}).get('maxContextTokens') or 6000)))
    candidates, truncated = fuse_evidence(branches, limit=min(60, max(top_n * 3, 3)), max_chars=token_budget * 3)
    items, model_items = [], []
    for item in candidates:
        item['model_reference'] = evidence_reference(item)
        item['citation_link'] = '#knowledge-source=' + quote(item['model_reference'], safe='')
        passage = model_passage(item)
        if not within_token_budget([*model_items, passage], token_budget - 300):
            truncated = True
            continue
        items.append(item)
        model_items.append(passage)
    pages = supported_wiki_pages(branches['wiki'].get('pages', []), items)
    relations = supported_graph_relations(branches['graph'].get('relations', []), items)
    graph_context = []
    for relation in model_relations(relations, items):
        if not within_token_budget([model_items, *graph_context, relation], token_budget - 200):
            truncated = True
            continue
        graph_context.append(relation)
    attach_usage_targets(items, pages, relations)
    states = {name: {key: result[key] for key in ('status', 'durationMs')} | {'count': len(result.get('items', []))}
              for name, result in branches.items()}
    status = 'completed' if items else 'service_unavailable' if any(value['status'] in {'failed', 'timeout'} for value in states.values()) else 'empty'
    bundle = evidence_bundle(query, items, language)
    payload = {'success': True, 'query': query, 'language': language, 'retrieval_mode': 'unified',
            'retrieval_status': status, 'branches': states, 'items': model_items, 'total': len(items) if status != 'service_unavailable' else None,
            'truncated': truncated or bool(branches['graph'].get('truncated')), 'wiki_pages': [{key: page[key] for key in ('title', 'nextQuery', 'contextStatus') if key in page} for page in pages], 'graph_relations': graph_context,
            'message': branch_message('original', branches['original']['status'], len(branches['original'].get('items', [])), language),
            'answer': '', 'evidence_available': bool(items),
            'guidance': 'These are evidence candidates, not an answer. Cite supported claims immediately with Markdown links '
                        'using the exact citation_link, for example [1](#knowledge-source=e%3Aexample). '
                        'Use each item citation_link verbatim; the label may be a short number. '
                        'Cite each distinct factual assertion and each table row with its actual supporting passage. '
                        'One source table row cannot support other rows or establish that a list is complete. '
                        'Do not cite every candidate. A citation records an explicit reference, not proof that a claim is correct. '
                        'Graph relation evidence keys refer to the suffix of the corresponding citation_link after URL decoding. '
                        'Wiki and graph are derived from the same original sources, not independent votes. '
                        'Preserve source scope, dates, and uncertainty; read original passages when evidence is insufficient. '
                        'A failed, disabled, or truncated branch cannot establish absence of a fact.'}

    if items:
        payload['_execution_evidence_bundle'] = bundle
    return payload
