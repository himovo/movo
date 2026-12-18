"""Optional publication projections; community reads preserve stored content."""

from .knowledge_lifecycle import policy


async def documents(main_id, rows):
    resolver = getattr(policy(), 'project_documents', None)
    return await resolver(main_id, rows) if resolver else rows


async def wiki_pages(main_id, rows):
    resolver = getattr(policy(), 'project_wiki_pages', None)
    return await resolver(main_id, rows) if resolver else rows


def document_catalog_pipeline(main_id):
    resolver = getattr(policy(), 'document_catalog_pipeline', None)
    return resolver(main_id) if resolver else []


async def decorate_catalog_items(main_id, items):
    resolver = getattr(policy(), 'decorate_catalog_items', None)
    return await resolver(main_id, items) if resolver else items
