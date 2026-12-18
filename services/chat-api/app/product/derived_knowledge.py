"""Optional access restriction for source-backed derived knowledge."""

from .extensions import get_product_extension


async def allowed(main_id, user_id, kind, identity):
    policy = get_product_extension().knowledge_access_policy
    resolver = getattr(policy, 'derived_allowed', None)
    return await resolver(main_id=main_id, user_id=user_id, kind=kind, identity=identity) if resolver else True
