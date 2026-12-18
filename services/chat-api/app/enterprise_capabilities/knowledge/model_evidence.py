"""Model evidence uses short citation targets and leaves source anchors server-side."""

import hashlib
import json

from app.context_engine.token_budget import estimate_tokens


def evidence_reference(item: dict) -> str:
    identity = json.dumps([item['documentId'], item['chunkId'], item['generationId']])
    return 'e:' + hashlib.sha256(identity.encode()).hexdigest()[:16]


def model_passage(item: dict) -> dict:
    return {
        'citation_link': item['citation_link'],
        'text': item['text'],
        'matchedBy': item['matchedBy'],
    }


def model_relations(relations: list[dict], items: list[dict]) -> list[dict]:
    references = {item['citation_ref']: item['model_reference'] for item in items}
    output = []
    for relation in relations:
        primary = references[f"{relation['documentId']}:{relation['chunkId']}"]
        row = {key: relation[key] for key in ('source', 'type', 'target', 'assertion') if relation.get(key)}
        row['evidence'] = [primary]
        state = relation.get('stateEvidence') or {}
        for reference in state.get('sourceRefs', []):
            if reference in references and references[reference] not in row['evidence']:
                row['evidence'].append(references[reference])
        qualifiers = [
            {'label': qualifier.get('label'), 'value': qualifier.get('value'),
             'evidence': [references[ref] for ref in qualifier['sourceRefs'] if ref in references]}
            for qualifier in relation.get('qualifiers', [])
        ]
        if qualifiers:
            row['qualifiers'] = qualifiers
        output.append(row)
    return output


def within_token_budget(value: object, budget: int) -> bool:
    return estimate_tokens(json.dumps(value, ensure_ascii=False, separators=(',', ':'))) <= budget
