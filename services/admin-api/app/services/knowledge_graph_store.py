"""Read bounded Neo4j graph slices and verify live document provenance."""

import asyncio
from collections import defaultdict
from typing import Any

from neo4j import GraphDatabase

from app.core.config import settings
from app.core.db import get_db
from app.services.usage_store import enrich_usage
from app.services.graph_candidates import select_candidates
from app.services.graph_qualifiers import decode_qualifiers, decode_state_evidence
from app.services.graph_properties import property_text, property_identity


def _driver():
    if not settings.graph_neo4j_uri or not settings.graph_neo4j_password:
        raise RuntimeError("Knowledge graph backend is not configured")
    return GraphDatabase.driver(settings.graph_neo4j_uri,
                                auth=(settings.graph_neo4j_user, settings.graph_neo4j_password),
                                connection_timeout=8)


def graph_health() -> bool:
    with _driver() as driver:
        driver.verify_connectivity()
    return True


def _read_rows(main_id: str, center: str = "", query: str = "", limit: int = 100) -> tuple[list[dict], list[dict], int]:
    with _driver() as driver:
        candidates, total = select_candidates(driver, main_id, center, query, limit)
        ids = [row["id"] for row in candidates]
        matched = {row["id"] for row in candidates if row["matched"]}
        if not ids:
            return [], [], total
        mentions, _, _ = driver.execute_query("""MATCH (e:KgEntity {tenant:$tenant})<-[:MENTIONS]-(m:KgMention)
            WHERE e.id IN $ids RETURN e.id AS id, e.name AS name,
            coalesce(e.display_name, e.name) AS display_name, e.kind AS kind,
            m.description AS description, m.document AS document, m.generation AS generation,
            m.attributes AS attributes, m.attribute_quotes AS attribute_quotes, m.chunk AS chunk""",
            tenant=main_id, ids=ids)
        facts, _, _ = driver.execute_query("""MATCH (f:KgFact {tenant:$tenant})-[:SUBJECT]->(s:KgEntity),
            (f)-[:OBJECT]->(o:KgEntity) WHERE s.id IN $ids AND o.id IN $ids
            RETURN f.id AS id, s.id AS source, o.id AS target,
            f.type AS type, f.description AS description, f.quote AS quote,
            f.assertion AS assertion, f.state_evidence AS state_evidence, f.qualifiers AS qualifiers,
            f.document AS document, f.generation AS generation, f.chunk AS chunk
            ORDER BY f.id""", tenant=main_id, ids=ids)
    return ([{**dict(row), "search_match": row["id"] in matched} for row in mentions],
            [dict(row) for row in facts],
            total)


async def _live_documents(main_id: str, document_ids: set[str]) -> dict[str, dict]:
    if not document_ids:
        return {}
    cursor = get_db().knowledge_documents.find({
        "main_id": main_id, "_id": {"$in": list(document_ids)}, "deleted_at": None,
        "$or": [{"scope": "organization"}, {"scope": {"$exists": False}}],
    })
    from app.product.knowledge_projection import documents
    rows = await documents(main_id, [doc async for doc in cursor])
    return {str(doc['_id']): doc for doc in rows if doc.get('status') == 'indexed'}


async def read_graph(main_id: str, *, center: str = "", limit: int = 100,
                     query: str = "") -> dict[str, Any]:
    mentions, facts, candidate_total = await asyncio.to_thread(_read_rows, main_id, center, query, limit)
    documents = await _live_documents(main_id, {str(row["document"]) for row in [*mentions, *facts]})
    hidden = {(str(item["source"]), str(item["target"]), str(item["type"])) async for item in
              get_db().knowledge_graph_hidden_relations.find({"main_id": main_id, "hidden": True},
                                                              {"source": 1, "target": 1, "type": 1})}
    chunk_ids = {str(row["chunk"]) for row in [*mentions, *facts] if row.get("chunk")}
    chunk_ids.update(str(chunk_id) for fact in facts for qualifier in decode_qualifiers(fact.get('qualifiers'))
                     for chunk_id in qualifier.get('chunkIds', []))
    chunk_ids.update(str(chunk_id) for fact in facts for chunk_id in decode_state_evidence(fact.get('state_evidence')).get('chunkIds', []))
    valid_chunks: set[tuple[str, str, str]] = set()
    chunk_texts = {}
    if chunk_ids:
        cursor = get_db().knowledge_document_chunks.find({
            "main_id": main_id, "chunk_id": {"$in": list(chunk_ids)}, "deleted_at": None,
        }, {"document_id": 1, "generation_id": 1, "chunk_id": 1, "text": 1})
        async for row in cursor:
            identity = (str(row.get('document_id') or ''), str(row.get('generation_id') or ''), str(row.get('chunk_id') or ''))
            valid_chunks.add(identity)
            chunk_texts[identity] = str(row.get('text') or '')

    def live(row: dict) -> bool:
        document = documents.get(str(row["document"]))
        return bool(document and (str(row["document"]), str(row["generation"]), str(row["chunk"])) in valid_chunks and
                    str(document.get("graph_generation_id") or "") == str(row["generation"]) and
                    str(document.get("active_generation_id") or "") == str(row["generation"]))

    present: dict[str, dict] = {}
    sources: dict[str, set[str]] = defaultdict(set)
    seen_attributes = set()
    for row in mentions:
        if not live(row):
            continue
        node = present.setdefault(row["id"], {"id": row["id"], "title": row.get("display_name") or row["name"],
                                               "kind": row["kind"], "description": "", "attributes": [],
                                               "attributeEvidence": [], "searchMatch": bool(row.get("search_match"))})
        if row.get("description"):
            node["description"] = row["description"]
        sources[row["id"]].add(str(row["document"]))
        attributes = {property_identity(text): text for text in node["attributes"]}
        for text in row.get("attributes") or []:
            attributes.setdefault(property_identity(text), property_text(text))
        node["attributes"] = list(attributes.values())[:30]
        for text, quote in zip(row.get("attributes") or [], row.get("attribute_quotes") or []):
            text = property_text(text)
            attribute_key = (row['id'], property_identity(text), quote, row['document'], row['chunk'])
            if attribute_key in seen_attributes:
                continue
            seen_attributes.add(attribute_key)
            if len(node["attributeEvidence"]) < 50:
                node["attributeEvidence"].append({"text": text, "quote": quote,
                                                   "documentId": str(row["document"]),
                                                   "documentTitle": documents[str(row["document"])].get("name") or "",
                                                   "chunkId": str(row["chunk"])})
    edges: dict[tuple[str, str, str], dict] = {}
    for fact in facts:
        if not live(fact) or fact["source"] not in present or fact["target"] not in present:
            continue
        state_evidence = decode_state_evidence(fact.get('state_evidence'))
        if state_evidence and not any(state_evidence['quote'] in chunk_texts.get(
                (str(fact['document']), str(fact['generation']), str(cid)), '') for cid in state_evidence['chunkIds']):
            continue
        edge_key = (fact["source"], fact["target"], fact["type"])
        edge = edges.setdefault(edge_key, {"source": fact["source"], "target": fact["target"],
                                           "type": fact["type"], "hidden": edge_key in hidden, "evidence": []})
        edge["evidence"].append({"id": fact["id"], "documentId": fact["document"],
                                 "documentTitle": documents[str(fact["document"])].get("name") or "",
                                 "chunkId": fact["chunk"], "quote": fact["quote"],
                                 "description": fact["description"],
                                 "assertion": fact.get("assertion") or "established",
                                 "stateEvidence": state_evidence,
                                 "qualifiers": [qualifier for qualifier in decode_qualifiers(fact.get("qualifiers"))
                                    if any(qualifier['quote'] in chunk_texts.get((str(fact['document']), str(fact['generation']), str(cid)), '')
                                           for cid in qualifier.get('chunkIds', []))]})
    links: dict[str, int] = defaultdict(int)
    for source, target, relation_type in edges:
        if edges[(source, target, relation_type)]["hidden"]:
            continue
        links[source] += 1
        links[target] += 1
    selected = list(present.values())
    if query and not center:
        matches = {node["id"] for node in selected if node["searchMatch"]}
        contextual = set(matches)
        for (source, target, _), edge in edges.items():
            if not edge["hidden"] and (source in matches or target in matches):
                contextual.update((source, target))
        selected = [node for node in selected if node["id"] in contextual]
    selected.sort(key=lambda node: (not node["searchMatch"], -links[node["id"]], node["title"].casefold(), node["id"]))
    if center and center in present:
        neighbors = {center, *(target if source == center else source for source, target, _ in edges
                                if source == center or target == center)}
        selected = [present[center], *(node for node in selected if node["id"] in neighbors and node["id"] != center)]
    selected = selected[:limit]
    selected_ids = {node["id"] for node in selected}
    for node in selected:
        node["linkCount"] = links[node["id"]]
        node["sourceCount"] = len(sources[node["id"]])
        node["sources"] = [{"documentId": document_id, "documentTitle": documents[document_id].get("name") or ""}
                           for document_id in sorted(sources[node["id"]])]
    await enrich_usage(main_id, 'graph', selected, db=get_db())
    visible_edges = [edge for edge in edges.values() if edge["source"] in selected_ids and edge["target"] in selected_ids]
    return {"nodes": selected, "edges": visible_edges[:500], "total": candidate_total,
            "truncated": len(selected) < candidate_total or len(visible_edges) > 500}
