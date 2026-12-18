"""Identify explicit source links without inferring model attribution."""

import re
from urllib.parse import unquote


def annotate_citations(payload: dict, answer: str) -> dict:
    text = re.sub(r'```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`', '', answer)
    references = {
        unquote(target)
        for target in re.findall(r'\[[^\]\n]+\]\(#knowledge-source=([^\s)]+)\)', text)
    }
    return {**payload, 'sources': [
        {**source, 'citation_status': 'cited' if (
            source.get('citation_id') in references
            or f"{source.get('document_id')}:{source.get('chunk_id')}" in references
        ) else 'candidate'}
        if source.get('retrieval_channels') else source
        for source in payload.get('sources', [])
    ]}
