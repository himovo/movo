"""Validate model graph output against source chunks before publication."""

import re
import json
import unicodedata
import logging
from collections import Counter
from typing import Any

from app.services.wiki_document import ordered_segments
from app.services.wiki_llm import call_graph_json as call_json
from app.services.graph_prompts import ENTITY_SYSTEM, RELATION_SYSTEM
from app.services.graph_identity import consolidate_aliases
from app.services.graph_admission import admit_node, attach_properties, validated_qualifiers, compatible_endpoints
from app.services.graph_properties import add_property, normalize_properties
from app.services.graph_assertions import resolve_assertion
from app.services.graph_relation_types import normalize_relation_types

from app.services.graph_relation_catalog import DEFAULT_RELATION_TYPES, SYMMETRIC_RELATION_TYPES
from app.services.graph_relation_guidance import build_relation_prompt

RELATION_TYPES = frozenset(DEFAULT_RELATION_TYPES)
logger = logging.getLogger(__name__)
EXTRACTION_VERSION = 4


def key(value: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value).casefold())


def _citations(raw: Any, chunks: dict[str, str]) -> list[str]:
    return list(dict.fromkeys(value for value in raw if isinstance(value, str) and value in chunks)) if isinstance(raw, list) else []


def extract_graph(main_id: str, model_id: str, chunks: list[dict[str, Any]], progress=None,
                  relation_types: list[str] | None = None) -> tuple[list[dict], list[dict]]:
    entities: dict[tuple[str, str], dict] = {}
    relations: dict[tuple[str, str, str, str], dict] = {}
    allowed_types = frozenset(normalize_relation_types(relation_types if relation_types is not None else list(RELATION_TYPES)))
    segments = ordered_segments(chunks, max_chars=10000)
    batches = []
    properties = []
    proposed_nodes = 0
    for index, segment in enumerate(segments):
        if progress:
            progress(index, max(1, len(segments) * 2))
        source: dict[str, str] = {}
        for part in segment:
            source[part["id"]] = source.get(part["id"], "") + part["text"]
        text = "\n\n".join(f"[{part['id']}] {part['text']}" for part in segment)
        result = call_json(main_id, model_id, ENTITY_SYSTEM, f"<source_chunks>\n{text}\n</source_chunks>")
        batches.append((source, text))
        properties.append((source, result.get("properties", [])))
        node_rejections = Counter()
        for raw in result.get("entities", []) if isinstance(result.get("entities"), list) else []:
            proposed_nodes += 1
            if not isinstance(raw, dict):
                continue
            name = str(raw.get("name") or "").strip()[:200]
            kind = str(raw.get("kind") or "")
            cited = _citations(raw.get("chunkIds"), source)
            aliases = [str(alias).strip() for alias in raw.get("aliases", []) if isinstance(alias, str)] if isinstance(raw.get("aliases"), list) else []
            cited = [chunk_id for chunk_id in cited if any(term and term in source[chunk_id] for term in [name, *aliases])]
            if not name or kind not in {"entity", "concept"} or not cited:
                continue
            admission, reason = admit_node(raw, source)
            if not admission:
                node_rejections[reason] += 1
                continue
            aliases = [alias for alias in aliases if alias and any(alias in source[chunk_id] for chunk_id in cited)]
            identity = (kind, key(name))
            entry = entities.setdefault(identity, {"name": name, "kind": kind, "aliases": [], "description": "", "chunkIds": set(), "attributes": {}})
            entry["semanticType"] = admission["semanticType"]
            entry["admission"] = admission
            entry["chunkIds"].update(cited)
            entry["description"] = str(raw.get("description") or entry["description"]).strip()[:1000]
            entry["aliases"] = list(dict.fromkeys([*entry["aliases"], *(alias[:200] for alias in aliases)]))[:30]
            for attribute in raw.get("attributes", []) if isinstance(raw.get("attributes"), list) else []:
                if not isinstance(attribute, dict):
                    continue
                claim = str(attribute.get("text") or "").strip()[:300]
                support = str(attribute.get("quote") or "").strip()[:500]
                attribute_chunks = [chunk_id for chunk_id in _citations(attribute.get("chunkIds"), source)
                                    if support and support in source[chunk_id]]
                if claim and attribute_chunks:
                    add_property(entry['attributes'], claim, support, attribute_chunks)
        logger.info('Graph node admission: segment=%d rejected=%s', index, dict(node_rejections))
    if proposed_nodes and not entities:
        raise ValueError('All proposed graph nodes failed source-backed admission; existing graph must be retained')
    for source, items in properties:
        attached = attach_properties(items, entities, source)
        logger.info('Graph property placement: attached=%d', attached)
    entities, _ = consolidate_aliases(entities, [], key)
    normalize_properties(entities)
    for index, (source, text) in enumerate(batches):
        if progress:
            progress(len(segments) + index, max(1, len(segments) * 2))
        candidates = [entry for entry in entities.values() if entry["chunkIds"].intersection(source)]
        if len(candidates) < 2:
            continue
        names = [entry["name"] for entry in candidates]
        local = {entry["name"]: identity for identity, entry in entities.items()
                 if entry["chunkIds"].intersection(source) and names.count(entry["name"]) == 1}
        inventory = [{field: entry[field] for field in ("name", "kind", "aliases", "description", "semanticType", "admission")}
                     for entry in candidates]
        prompt = build_relation_prompt(RELATION_SYSTEM, allowed_types)
        result = call_json(main_id, model_id, prompt,
                           "<entity_inventory>\n" + json.dumps(inventory, ensure_ascii=False) +
                           f"\n</entity_inventory>\n<source_chunks>\n{text}\n</source_chunks>")
        proposed = result.get('relations', []) if isinstance(result.get('relations'), list) else []
        rejected = Counter()
        accepted = 0
        for raw in proposed:
            if not isinstance(raw, dict):
                rejected['invalid_record'] += 1
                continue
            state, reason = resolve_assertion(raw, source)
            if state is None:
                rejected[reason] += 1
                continue
            assertion = state['assertion']
            qualifiers = validated_qualifiers(raw.get('qualifiers', []), source)
            if len(qualifiers) != len(raw.get('qualifiers') or []):
                rejected['unbacked_qualifier'] += 1
            source_name = str(raw.get("source") or "")
            target_name = str(raw.get("target") or "")
            relation_type = str(raw.get("type") or "").strip()
            quote = str(raw.get("quote") or "").strip()[:500]
            cited = _citations(raw.get("chunkIds"), source)
            if source_name not in local or target_name not in local:
                rejected['unknown_endpoint'] += 1
                continue
            if source_name == target_name:
                rejected['self_reference'] += 1
                continue
            if relation_type not in allowed_types:
                rejected['disallowed_type'] += 1
                continue
            if not quote:
                rejected['missing_quote'] += 1
                continue
            cited = [chunk_id for chunk_id in cited if quote in source[chunk_id]]
            if not cited:
                rejected['unbacked_quote'] += 1
                continue
            if local[source_name] == local[target_name]:
                rejected['collapsed_endpoint'] += 1
                continue
            if not compatible_endpoints(relation_type, entities[local[source_name]], entities[local[target_name]]):
                rejected['incompatible_endpoint_semantics'] += 1
                continue
            subject, target = local[source_name], local[target_name]
            if relation_type in SYMMETRIC_RELATION_TYPES:
                subject, target = sorted((subject, target))
            relation_key = (subject, relation_type, target, quote, assertion, json.dumps(qualifiers, sort_keys=True))
            if relation_key in relations:
                rejected['duplicate_relation'] += 1
                continue
            relations[relation_key] = {"source": subject, "target": target, "type": relation_type,
                                       "description": str(raw.get("description") or "").strip()[:1000], "quote": quote, "chunkIds": cited,
                                       "assertion": assertion, "stateEvidence": state['stateEvidence'], "qualifiers": qualifiers}
            accepted += 1
        logger.info('Graph relation validation: segment=%d entities=%d proposed=%d accepted=%d rejected=%s',
                    index, len(candidates), len(proposed), accepted, dict(rejected))
    for entity in entities.values():
        entity["chunkIds"] = sorted(entity["chunkIds"])
        entity["attributes"] = [{"text": claim, "quote": quote, "chunkIds": sorted(chunk_ids)}
                                for (claim, quote), chunk_ids in entity["attributes"].items()]
    return list(entities.values()), list(relations.values())
