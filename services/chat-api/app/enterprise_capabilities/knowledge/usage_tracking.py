"""Attribute cited original evidence to supported derived knowledge targets."""

import logging
from app.dsh_runtime.evidence_citations import annotate_citations
from .usage_store import record_usage

logger = logging.getLogger(__name__)


def attach_usage_targets(items: list[dict], pages: list[dict], relations: list[dict]) -> None:
    targets = {}
    for page in pages:
        for reference in page.get('sourceRefs', []):
            targets.setdefault(reference, set()).add(('wiki', str(page['id'])))
    for relation in relations:
        reference = f"{relation['documentId']}:{relation['chunkId']}"
        for endpoint in ('sourceId', 'targetId'):
            if relation.get(endpoint):
                targets.setdefault(reference, set()).add(('graph', str(relation[endpoint])))
    for item in items:
        item['usageTargets'] = [{'kind': kind, 'id': identity}
                                for kind, identity in sorted(targets.get(item['citation_ref'], set()))]


async def record_answer_usage(main_id: str, message_id: str, bundle: dict, answer: str) -> None:
    try:
        targets = set()
        for result in bundle.get('results', []):
            meta = result.get('meta') or {}
            reference = meta.get('citation_id')
            if not reference or meta.get('provenance') != 'unified_knowledge_retrieval':
                continue
            source = {'citation_id': reference, 'retrieval_channels': meta.get('retrieval_channels')}
            if annotate_citations({'sources': [source]}, answer)['sources'][0].get('citation_status') != 'cited':
                continue
            for target in meta.get('usage_targets') or []:
                if target.get('kind') in {'wiki', 'graph'} and target.get('id'):
                    targets.add((target['kind'], str(target['id'])))
        for kind, identity in sorted(targets):
            await record_usage(main_id, kind, identity, 'question', message_id)
    except Exception:
        logger.exception('Knowledge usage recording failed')
