"""Optional distribution-owned governance before a business side effect."""

from .extensions import get_product_extension


async def guard_operation(event, *, main_id, user_id, resource, payload):
    policy = get_product_extension().operation_policy
    if policy is not None:
        await policy.guard(event=event, main_id=str(main_id), user_id=str(user_id),
                           resource=resource, payload=payload)


async def govern_tool(request, claims, tool, binding):
    policy = get_product_extension().operation_policy
    if policy is None: return False
    return await policy.govern_tool(request=request, claims=claims, tool=tool, binding=binding)


async def govern_chat_selection(request, *, main_id, user_id, selection, user_message_id=None):
    policy = get_product_extension().operation_policy
    resolver = getattr(policy, 'govern_chat_selection', None)
    if resolver:
        await resolver(request=request, main_id=main_id, user_id=user_id,
                       selection=selection, user_message_id=user_message_id)


async def validate_profile(snapshot):
    policy = get_product_extension().operation_policy
    resolver = getattr(policy, 'validate_profile', None)
    if resolver: await resolver(snapshot)


def accepts_runtime_execution_context():
    return get_product_extension().operation_policy is not None
