"""Bounded, source-preserving evidence fusion without comparing unlike scores."""


def fuse_evidence(branches: dict, limit: int, max_chars: int) -> tuple[list[dict], bool]:
    merged, order = {}, []
    # Interleave branches so a verbose branch cannot consume the whole budget.
    lists = [value.get('items', []) for value in branches.values()]
    for rank in range(max((len(rows) for rows in lists), default=0)):
        for rows in lists:
            if rank >= len(rows):
                continue
            item = rows[rank]
            key = (item['documentId'], item['chunkId'], item.get('generationId', ''))
            if key not in merged:
                merged[key] = {**item, 'matchedBy': list(item.get('matchedBy', []))}
                order.append(key)
            else:
                merged[key]['matchedBy'] = list(dict.fromkeys([*merged[key]['matchedBy'], *item.get('matchedBy', [])]))
                merged[key]['relations'] = [*merged[key].get('relations', []), *item.get('relations', [])]
    output, used = [], 0
    for key in order:
        if len(output) >= limit or used >= max_chars:
            break
        item = merged[key]
        text = str(item.get('contextualText') or item.get('text') or '')
        width = min(5000, max_chars - used)
        quote = str(item.get('quote') or '')
        position = text.find(quote) if quote else -1
        start = max(0, position - width // 4) if position >= 0 else 0
        clipped = text[start:start + width]
        if not clipped:
            continue
        item = {**item, 'text': clipped, 'contextualText': clipped,
                'citation_ref': f"{item['documentId']}:{item['chunkId']}", 'excerptTruncated': len(clipped) < len(text)}
        output.append(item)
        used += len(clipped)
    return output, len(output) < len(order) or any(row['excerptTruncated'] for row in output)
