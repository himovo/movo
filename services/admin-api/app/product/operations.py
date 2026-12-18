"""Optional execution-before-side-effect interception for distribution policy."""

from .extensions import get_admin_product_extension


async def intercept_operation(operation, tenant, user, resource, parameters):
    policy = getattr(get_admin_product_extension(), 'operation_policy', None)
    if policy is None: return None
    return await policy.intercept(operation, tenant, user, resource, parameters)
