"""Optional distribution hooks; community uploads retain their current behavior."""

from .extensions import get_admin_product_extension


def policy():
    return getattr(get_admin_product_extension(), 'knowledge_lifecycle', None)


async def document_created(tenant, document, user, previous):
    extension = policy()
    if extension is not None:
        await extension.document_created(tenant, document, user, previous)


async def document_indexed(tenant, document):
    extension = policy()
    handler = getattr(extension, 'document_indexed', None) if extension is not None else None
    if handler is not None:
        await handler(tenant, document)


def retains_versions():
    return policy() is not None


async def protected_generations(tenant, document_id):
    resolver = getattr(policy(), 'protected_generations', None)
    return set(await resolver(tenant, document_id)) if resolver else set()
