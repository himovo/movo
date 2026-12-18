"""Expose derived context only when its original evidence survived fusion."""


def supported_wiki_pages(pages: list[dict], items: list[dict]) -> list[dict]:
    available = {item['citation_ref'] for item in items if not item.get('excerptTruncated')}
    output = []
    for page in pages:
        refs = set(page.get('sourceRefs') or [])
        retained = refs.intersection(available)
        if not retained:
            continue
        complete = bool(page.get('sourcesComplete')) and refs.issubset(available)
        output.append({
            **page,
            'body': str(page.get('body') or '')[:1500] if complete else '',
            'description': page.get('description', '') if complete else '',
            'sourceRefs': sorted(retained),
            'contextStatus': 'supported' if complete else 'read_originals_required',
        })
    return output


def supported_graph_relations(relations: list[dict], items: list[dict]) -> list[dict]:
    originals = {item['citation_ref']: item['text'] for item in items}
    return [{**relation, 'qualifiers': [qualifier for qualifier in relation.get('qualifiers', [])
             if qualifier.get('sourceRefs') and all(
                 qualifier.get('quote') in originals.get(reference, '') for reference in qualifier['sourceRefs'])]}
            for relation in relations
            if relation.get('quote') and relation['quote'] in originals.get(
                f"{relation['documentId']}:{relation['chunkId']}", '')
            and (not relation.get('stateEvidence') or (
                relation['stateEvidence'].get('sourceRefs') and any(
                    relation['stateEvidence'].get('quote') in originals.get(reference, '')
                    for reference in relation['stateEvidence']['sourceRefs'])))]
