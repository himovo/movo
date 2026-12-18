"""Evidence-based admission decisions independent of domain-specific vocabulary."""

from app.services.graph_properties import add_property

NODE_BASES = {'identified_object', 'defined_subject', 'operational_object'}
SEMANTIC_TYPES = {'object', 'concept', 'activity'}
RELATION_ENDPOINT_REQUIREMENTS = {'PRECEDES': ({'activity'}, {'activity'})}


def compatible_endpoints(relation_type: str, source: dict, target: dict) -> bool:
    signature = RELATION_ENDPOINT_REQUIREMENTS.get(relation_type)
    return signature is None or (source.get('semanticType') in signature[0] and target.get('semanticType') in signature[1])


def admit_node(raw: dict, source: dict[str, str]) -> tuple[dict | None, str]:
    admission = raw.get('admission')
    if not isinstance(admission, dict):
        return None, 'missing_admission'
    basis = admission.get('basis')
    semantic_type = raw.get('semanticType')
    if basis not in NODE_BASES or semantic_type not in SEMANTIC_TYPES:
        return None, 'invalid_admission'
    if raw.get('kind') == 'concept' and basis == 'identified_object':
        return None, 'unjustified_concept'
    if ((basis == 'defined_subject' and semantic_type != 'concept')
            or (basis == 'operational_object' and semantic_type != 'activity')
            or (basis == 'identified_object' and semantic_type != 'object')):
        return None, 'inconsistent_admission'
    quote = str(admission.get('quote') or '').strip()
    ids = admission.get('chunkIds')
    ids = [value for value in ids if isinstance(value, str) and value in source and quote and quote in source[value]] if isinstance(ids, list) else []
    if not ids:
        return None, 'unbacked_admission'
    return {'basis': basis, 'quote': quote, 'chunkIds': list(dict.fromkeys(ids)), 'semanticType': semantic_type}, ''


def validated_qualifiers(raw, source: dict[str, str]) -> list[dict]:
    output = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        label, value, quote = (str(item.get(field) or '').strip() for field in ('label', 'value', 'quote'))
        ids = item.get('chunkIds')
        ids = [cid for cid in ids if isinstance(cid, str) and cid in source and quote and quote in source[cid]] if isinstance(ids, list) else []
        if label and value and ids:
            output.append({'label': label[:100], 'value': value[:500], 'quote': quote[:1000], 'chunkIds': list(dict.fromkeys(ids))})
    return output


def attach_properties(properties, entities: dict, source: dict[str, str]) -> int:
    attached = 0
    for item in properties if isinstance(properties, list) else []:
        if not isinstance(item, dict):
            continue
        owners = [entry for entry in entities.values() if entry['name'] == item.get('owner') and entry['chunkIds'].intersection(source)]
        if len(owners) != 1:
            continue
        for prop in validated_qualifiers([item], source):
            claim = f"{prop['label']}: {prop['value']}"
            add_property(owners[0]['attributes'], claim, prop['quote'], prop['chunkIds'])
            owners[0]['chunkIds'].update(prop['chunkIds'])
            attached += 1
    return attached
