"""Optional publication retention supplied by the distribution access policy."""

from app.services.retrieval_access_policy import get_knowledge_retrieval_access_policy


def protected_generations(main_id, document_id):
    resolver = getattr(get_knowledge_retrieval_access_policy(), 'protected_generations', None)
    return set(resolver(main_id, document_id)) if resolver else set()
