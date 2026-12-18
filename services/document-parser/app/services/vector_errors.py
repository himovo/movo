"""Summarize storage failures without copying source paragraphs or vectors into logs."""


def batch_error_message(rows):
    messages = []
    for row in rows:
        errors = (row.get('result') or {}).get('errors') or {}
        entries = errors.get('error', []) if isinstance(errors, dict) else []
        for entry in entries:
            message = str(entry.get('message') or '')[:500] if isinstance(entry, dict) else ''
            if message and message not in messages: messages.append(message)
            if len(messages) >= 3: break
        if len(messages) >= 3: break
    detail = '; '.join(messages) or 'The vector store rejected the batch'
    return f'Weaviate batch upsert failed for {len(rows)} object(s): {detail}'
