"""Internal, tenant-scoped graph evidence lookup; callers recheck user access."""

import re
from app.core.db import get_db
from app.services.graph_store import graph_driver
from app.services.graph_qualifiers import decode_qualifiers, decode_state_evidence


def search_graph_evidence(main_id: str, query: str, limit: int = 20, document_ids: list[str] | None = None) -> dict:
    config = (get_db().knowledge_document_settings.find_one({'main_id': main_id, 'kind': 'knowledge'}) or {}).get('config') or {}
    if not (config.get('retrieval') or {}).get('graphEnabled', False):
        return {'status': 'disabled', 'relations': []}
    terms = re.findall(r'[A-Za-z0-9_+.-]{2,}', query)
    for group in re.findall(r'[\u3400-\u9fff]{2,}', query):
        terms.extend(group[i:i + 2] for i in range(len(group) - 1))
    terms = list(dict.fromkeys([query.strip(), *terms]))[:16]
    with graph_driver() as driver:
        rows, _, _ = driver.execute_query('''MATCH (seed:KgEntity {tenant:$tenant})
            WHERE ($documents IS NULL OR EXISTS {
                MATCH (seed)<-[:SUBJECT|OBJECT]-(fact:KgFact {tenant:$tenant})
                WHERE fact.document IN $documents
            }) AND any(term IN $terms WHERE toLower(seed.name) CONTAINS toLower(term)
                OR any(alias IN coalesce(seed.alias_keys, []) WHERE alias CONTAINS toLower(term)))
            WITH seed ORDER BY seed.id LIMIT 30
            MATCH (seed)<-[:SUBJECT|OBJECT]-(f:KgFact {tenant:$tenant})
            WHERE $documents IS NULL OR f.document IN $documents
            MATCH (f)-[:SUBJECT]->(s:KgEntity {tenant:$tenant}),
                  (f)-[:OBJECT]->(o:KgEntity {tenant:$tenant})
            RETURN DISTINCT f.id AS id, s.id AS sourceId, o.id AS targetId,
                coalesce(s.display_name,s.name) AS source, coalesce(o.display_name,o.name) AS target,
                f.type AS type, f.description AS description, f.quote AS quote,
                f.assertion AS assertion, f.state_evidence AS state_evidence, f.qualifiers AS qualifiers,
                f.document AS documentId, f.generation AS generationId, f.chunk AS chunkId
            ORDER BY id LIMIT $limit''', tenant=main_id, terms=terms, documents=document_ids, limit=min(100, limit))
        relations = [dict(row) for row in rows]
        for relation in relations:
            relation["qualifiers"] = decode_qualifiers(relation.get("qualifiers"))
            relation["assertion"] = relation.get("assertion") or "established"
            relation["stateEvidence"] = decode_state_evidence(relation.pop("state_evidence", None))
    return {'status': 'completed' if relations else 'empty', 'relations': relations}
