"""Derive assertion state from explicitly cited evidence modality, not business words."""

STATE_MAP = {
    'actual': 'established', 'ongoing': 'ongoing', 'intended': 'planned',
    'required': 'normative', 'conditional': 'conditional',
}


def resolve_assertion(raw: dict, source: dict[str, str]) -> tuple[dict | None, str]:
    evidence = raw.get('stateEvidence')
    if not isinstance(evidence, dict):
        return None, 'missing_state_evidence'
    mode = evidence.get('mode')
    if mode not in STATE_MAP:
        return None, 'unsupported_state'
    quote = str(evidence.get('quote') or '').strip()
    ids = evidence.get('chunkIds')
    ids = [cid for cid in ids if isinstance(cid, str) and cid in source and quote and quote in source[cid]] if isinstance(ids, list) else []
    if not ids:
        return None, 'unbacked_state_evidence'
    return {'assertion': STATE_MAP[mode], 'stateEvidence': {
        'mode': mode, 'quote': quote, 'chunkIds': list(dict.fromkeys(ids)),
    }}, ''
