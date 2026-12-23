"""Versioned, provenance-bearing knowledge graph persistence in Neo4j."""

import json
from contextlib import contextmanager
from uuid import uuid4

from neo4j import GraphDatabase

from app.core.config import settings
from app.core.db import get_db
from app.services.graph_extraction import key
from app.services.graph_prompts import IDENTITY_SYSTEM
from app.services.wiki_llm import call_graph_json as call_json


@contextmanager
def graph_driver():
    if not settings.graph_neo4j_uri or not settings.graph_neo4j_password:
        raise RuntimeError("Knowledge graph backend is not configured")
    driver = GraphDatabase.driver(settings.graph_neo4j_uri,
                                  auth=(settings.graph_neo4j_user, settings.graph_neo4j_password),
                                  connection_timeout=8)
    try:
        driver.verify_connectivity()
        yield driver
    finally:
        driver.close()


def ensure_schema(driver) -> None:
    driver.execute_query("CREATE CONSTRAINT kg_entity_id IF NOT EXISTS FOR (e:KgEntity) REQUIRE e.id IS UNIQUE")
    driver.execute_query("CREATE CONSTRAINT kg_mention_id IF NOT EXISTS FOR (m:KgMention) REQUIRE m.id IS UNIQUE")
    driver.execute_query("CREATE CONSTRAINT kg_fact_id IF NOT EXISTS FOR (f:KgFact) REQUIRE f.id IS UNIQUE")


def resolve_entities(driver, main_id: str, model_id: str, document_id: str, entities: list[dict]) -> None:
    for entity in entities:
        names = [entity["name"], *entity["aliases"]]
        keys = [key(name) for name in names if name]
        override = get_db().knowledge_graph_identity_overrides.find_one({
            "main_id": main_id, "document_id": document_id, "kind": entity["kind"], "name_key": key(entity["name"]),
        })
        if override:
            entity["id"] = str(override["entity_id"])
            entity["nameKey"] = key(entity["name"])
            entity["aliasKeys"] = list(dict.fromkeys(keys))
            continue
        records, _, _ = driver.execute_query(
            "MATCH (e:KgEntity {tenant:$tenant, kind:$kind}) "
            "WHERE e.name_key IN $keys OR any(k IN coalesce(e.alias_keys, []) WHERE k IN $keys) "
            "RETURN e.id AS id, e.name AS name, e.kind AS kind, e.description AS description LIMIT 20",
            tenant=main_id, kind=entity["kind"], keys=keys,
        )
        choice = ""
        if records:
            result = call_json(main_id, model_id, IDENTITY_SYSTEM,
                               json.dumps({"candidate": {field: entity[field] for field in ("name", "kind", "aliases", "description")},
                                           "existing": [dict(record) for record in records]}, ensure_ascii=False))
            proposed = str(result.get("existingId") or "")
            if proposed in {record["id"] for record in records}:
                choice = proposed
        entity["id"] = choice or uuid4().hex
        entity["nameKey"] = key(entity["name"])
        entity["aliasKeys"] = list(dict.fromkeys(keys))


def replace_document(driver, main_id: str, document_id: str, generation_id: str,
                     entities: list[dict], relations: list[dict]) -> tuple[int, int]:
    entity_map = {(entity["kind"], key(entity["name"])): entity for entity in entities}
    entity_rows = [{"id": entity["id"], "tenant": main_id, "name": entity["name"],
                    "nameKey": entity["nameKey"], "aliasKeys": entity["aliasKeys"],
                    "kind": entity["kind"], "description": entity["description"]} for entity in entities]
    mentions = [{"id": uuid4().hex, "tenant": main_id, "document": document_id,
                 "generation": generation_id, "chunk": chunk_id, "entityId": entity["id"],
                 "description": entity["description"],
                 "semanticType": entity.get("semanticType", ""),
                 "admission": json.dumps(entity.get("admission") or {}, ensure_ascii=False),
                 "attributes": [item["text"] for item in entity.get("attributes", []) if chunk_id in item["chunkIds"]],
                 "attributeQuotes": [item["quote"] for item in entity.get("attributes", []) if chunk_id in item["chunkIds"]]}
                for entity in entities for chunk_id in entity["chunkIds"]]
    facts = [{"id": uuid4().hex, "tenant": main_id, "document": document_id,
              "generation": generation_id, "chunk": chunk_id, "subjectId": entity_map[relation["source"]]["id"],
              "objectId": entity_map[relation["target"]]["id"], "type": relation["type"],
              "description": relation["description"], "quote": relation["quote"],
              "assertion": relation.get("assertion", "established"),
              "stateEvidence": json.dumps(relation.get("stateEvidence") or {}, ensure_ascii=False),
              "qualifiers": json.dumps(relation.get("qualifiers") or [], ensure_ascii=False)}
             for relation in relations for chunk_id in relation["chunkIds"]
             if relation["source"] in entity_map and relation["target"] in entity_map]

    def write(tx):
        tx.run("MATCH (f:KgFact {tenant:$tenant, document:$document, generation:$generation}) DETACH DELETE f",
               tenant=main_id, document=document_id, generation=generation_id).consume()
        tx.run("MATCH (m:KgMention {tenant:$tenant, document:$document, generation:$generation}) DETACH DELETE m",
               tenant=main_id, document=document_id, generation=generation_id).consume()
        tx.run("UNWIND $rows AS row MERGE (e:KgEntity {id:row.id}) "
               "ON CREATE SET e.tenant=row.tenant, e.kind=row.kind, e.name=row.name, e.name_key=row.nameKey "
               "SET e.alias_keys=reduce(acc=coalesce(e.alias_keys, []), k IN row.aliasKeys | "
               "CASE WHEN k IN acc THEN acc ELSE acc + k END), e.description=row.description",
               rows=entity_rows).consume()
        tx.run("UNWIND $rows AS row MATCH (e:KgEntity {id:row.entityId}) "
               "CREATE (m:KgMention {id:row.id, tenant:row.tenant, document:row.document, generation:row.generation, chunk:row.chunk, description:row.description, semantic_type:row.semanticType, admission:row.admission, attributes:row.attributes, attribute_quotes:row.attributeQuotes})-[:MENTIONS]->(e)",
               rows=mentions).consume()
        tx.run("UNWIND $rows AS row MATCH (s:KgEntity {id:row.subjectId}), (o:KgEntity {id:row.objectId}) "
               "CREATE (f:KgFact {id:row.id, tenant:row.tenant, document:row.document, generation:row.generation, chunk:row.chunk, type:row.type, description:row.description, quote:row.quote, assertion:row.assertion, state_evidence:row.stateEvidence, qualifiers:row.qualifiers})-[:SUBJECT]->(s) "
               "CREATE (f)-[:OBJECT]->(o)", rows=facts).consume()
        tx.run("MATCH (e:KgEntity {tenant:$tenant}) WHERE NOT EXISTS {(e)<-[:MENTIONS]-(:KgMention)} DETACH DELETE e",
               tenant=main_id).consume()

    with driver.session() as session:
        session.execute_write(write)
    return len(entities), len(facts)


def remove_document(driver, main_id: str, document_id: str) -> None:
    def remove(tx):
        tx.run("MATCH (f:KgFact {tenant:$tenant, document:$document}) DETACH DELETE f",
               tenant=main_id, document=document_id).consume()
        tx.run("MATCH (m:KgMention {tenant:$tenant, document:$document}) DETACH DELETE m",
               tenant=main_id, document=document_id).consume()
        tx.run("MATCH (e:KgEntity {tenant:$tenant}) WHERE NOT EXISTS {(e)<-[:MENTIONS]-(:KgMention)} DETACH DELETE e",
               tenant=main_id).consume()
    with driver.session() as session:
        session.execute_write(remove)


def prune_document(driver, main_id: str, document_id: str, keep_generation: str) -> None:
    def prune(tx):
        tx.run("MATCH (f:KgFact {tenant:$tenant, document:$document}) WHERE f.generation <> $keep DETACH DELETE f",
               tenant=main_id, document=document_id, keep=keep_generation).consume()
        tx.run("MATCH (m:KgMention {tenant:$tenant, document:$document}) WHERE m.generation <> $keep DETACH DELETE m",
               tenant=main_id, document=document_id, keep=keep_generation).consume()
        tx.run("MATCH (e:KgEntity {tenant:$tenant}) WHERE NOT EXISTS {(e)<-[:MENTIONS]-(:KgMention)} DETACH DELETE e",
               tenant=main_id).consume()
    with driver.session() as session:
        session.execute_write(prune)
