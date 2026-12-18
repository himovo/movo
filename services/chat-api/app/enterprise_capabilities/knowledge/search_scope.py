"""Resolve explicit materials to a document scope before any retrieval branch."""

from .document_reader import _resolve_document
from app.knowledge_references.search import prepare_lookup, search_documents


async def selected_documents(context):
    references = list(context.turn_context.get('knowledge_references') or [])
    if not references:
        return None
    ids = set()
    for reference in references:
        refs = [reference]
        if reference.get('kind') == 'directory':
            lookup = await prepare_lookup(main_id=context.tenant_id, user_id=context.user_id, scope=reference['scope'])
            cursor = 0
            refs = []
            while True:
                page = await search_documents(main_id=context.tenant_id, user_id=context.user_id,
                    scope=reference['scope'], directory_id=reference['source_id'],
                    cursor=cursor, lookup=lookup, include_descendants=True)
                refs.extend(page['items'])
                cursor = page['next_cursor']
                if cursor is None:
                    break
        for ref in refs:
            if ref.get('kind') != 'document':
                continue
            doc = await _resolve_document(tenant_id=context.tenant_id, user_id=context.user_id,
                scope=str(ref.get('scope') or 'organization'), source_id=str(ref.get('source_id') or ''), require_parsed=False)
            if ref.get('document_id') and ref['document_id'] != str(doc['_id']):
                raise LookupError('knowledge_reference_changed')
            if ref.get('checksum') and ref['checksum'] != str(doc.get('checksum') or ''):
                raise LookupError('knowledge_reference_changed')
            ids.add(str(doc['_id']))
    return ids
