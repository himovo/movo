"""Explicit administrator corrections to extracted graph identities and links."""

from uuid import uuid4

from app.services.knowledge_graph_store import _driver


def rename_entity(main_id: str, entity_id: str, title: str) -> bool:
    with _driver() as driver:
        rows, _, _ = driver.execute_query(
            "MATCH (e:KgEntity {tenant:$tenant, id:$id}) SET e.display_name=$title RETURN e.id AS id",
            tenant=main_id, id=entity_id, title=title,
        )
    return bool(rows)


def merge_entities(main_id: str, source_id: str, target_id: str) -> tuple[str, str, list[str]] | None:
    if source_id == target_id:
        return None
    with _driver() as driver, driver.session() as session:
        def merge(tx):
            rows = list(tx.run("MATCH (source:KgEntity {tenant:$tenant, id:$source}), "
                               "(target:KgEntity {tenant:$tenant, id:$target}) "
                               "WHERE source.kind=target.kind RETURN source.kind AS kind, "
                               "source.name_key AS name_key",
                               tenant=main_id, source=source_id, target=target_id))
            if not rows:
                return None
            documents = [row["document"] for row in tx.run(
                "MATCH (m:KgMention {tenant:$tenant})-[:MENTIONS]->(source:KgEntity {tenant:$tenant, id:$source}) "
                "RETURN DISTINCT m.document AS document", tenant=main_id, source=source_id)]
            tx.run("MATCH (m:KgMention {tenant:$tenant})-[r:MENTIONS]->(source:KgEntity {tenant:$tenant, id:$source}) "
                   "MATCH (target:KgEntity {tenant:$tenant, id:$target}) DELETE r CREATE (m)-[:MENTIONS]->(target)",
                   tenant=main_id, source=source_id, target=target_id).consume()
            for rel in ("SUBJECT", "OBJECT"):
                tx.run(f"MATCH (f:KgFact {{tenant:$tenant}})-[r:{rel}]->(source:KgEntity {{tenant:$tenant, id:$source}}) "
                       f"MATCH (target:KgEntity {{tenant:$tenant, id:$target}}) DELETE r CREATE (f)-[:{rel}]->(target)",
                       tenant=main_id, source=source_id, target=target_id).consume()
            tx.run("MATCH (source:KgEntity {tenant:$tenant, id:$source}), "
                   "(target:KgEntity {tenant:$tenant, id:$target}) "
                   "SET target.alias_keys = reduce(acc = coalesce(target.alias_keys, []), k IN "
                   "coalesce(source.alias_keys, []) + [source.name_key] | CASE WHEN k IN acc THEN acc ELSE acc + k END) "
                   "DETACH DELETE source", tenant=main_id, source=source_id, target=target_id).consume()
            tx.run("MATCH (f:KgFact {tenant:$tenant})-[:SUBJECT]->(e:KgEntity)<-[:OBJECT]-(f) DETACH DELETE f",
                   tenant=main_id).consume()
            return rows[0]["kind"], rows[0]["name_key"], documents
        return session.execute_write(merge)


def split_entity(main_id: str, entity_id: str, document_id: str, title: str) -> tuple[str, str, str]:
    new_id = uuid4().hex
    with _driver() as driver, driver.session() as session:
        def split(tx):
            rows = list(tx.run("MATCH (source:KgEntity {tenant:$tenant, id:$id}) "
                               "MATCH (m:KgMention {tenant:$tenant, document:$document})-[:MENTIONS]->(source) "
                               "RETURN source.kind AS kind, source.name_key AS name_key LIMIT 1",
                               tenant=main_id, id=entity_id, document=document_id))
            if not rows:
                return None
            kind, name_key = rows[0]["kind"], rows[0]["name_key"]
            tx.run("CREATE (new:KgEntity {id:$new_id, tenant:$tenant, kind:$kind, name:$title, "
                   "name_key:$name_key, alias_keys:[], description:'', display_name:$title})",
                   new_id=new_id, tenant=main_id, kind=kind, title=title, name_key=name_key).consume()
            tx.run("MATCH (m:KgMention {tenant:$tenant, document:$document})-[r:MENTIONS]->(source:KgEntity {id:$id}) "
                   "MATCH (new:KgEntity {id:$new_id}) DELETE r CREATE (m)-[:MENTIONS]->(new)",
                   tenant=main_id, document=document_id, id=entity_id, new_id=new_id).consume()
            for rel in ("SUBJECT", "OBJECT"):
                tx.run(f"MATCH (f:KgFact {{tenant:$tenant, document:$document}})-[r:{rel}]->(source:KgEntity {{id:$id}}) "
                       f"MATCH (new:KgEntity {{id:$new_id}}) DELETE r CREATE (f)-[:{rel}]->(new)",
                       tenant=main_id, document=document_id, id=entity_id, new_id=new_id).consume()
            tx.run("MATCH (source:KgEntity {tenant:$tenant, id:$id}) "
                   "WHERE NOT EXISTS {(source)<-[:MENTIONS]-(:KgMention)} DETACH DELETE source",
                   tenant=main_id, id=entity_id).consume()
            return kind, name_key
        result = session.execute_write(split)
    if not result:
        raise ValueError("Entity contribution not found")
    return new_id, result[0], result[1]
