"""Run controls keep the existing admission lock and Runner ownership intact."""

import logging

from app.core.quota_policy import assert_quota_available
from .access import Conflict, target
from .contracts import guard_capabilities
from .approval import approval_status, with_approval
from .gateway import dispatch
from .resources import admit, prepare_files

logger = logging.getLogger(__name__)


async def resolve_approval(app, binding, user, message, action, *, db=None):
    """An approval has its own CAS and audit trail. A race cannot undo a queued message."""
    tools = app.require_tools()
    tenant = binding["tenant_id"]
    try:
        pending = await tools.list_pending(
            tenant_id=tenant, user_id=user, conversation_id=binding["conversation_id"],
        )
        if not any(
            item.action_id == action and item.status == "pending" and item.message_id == message
            and item.user_id == user and item.tenant_id == tenant
            and item.kernel_session_id == binding["kernel_session_id"]
            and item.conversation_id == binding["conversation_id"] for item in pending
        ):
            return "changed"
        if db is not None:
            current = await target(db, tenant, user, binding["conversation_id"], message)
            if current["kernel_session_id"] != binding["kernel_session_id"]:
                return "changed"
        row = await tools.decide(action, decision="rejected", actor_id=user, tenant_id=tenant,
                                 subject_user_id=user, grant_scope="once")
        return row.status
    except (LookupError, ValueError, PermissionError):
        return "changed"
    except Exception:
        logger.exception("Steering approval outcome unknown for %s", action)
        return "unknown"


async def execute(app, db, identity, method, message, command, steering_id=None):
    tenant, user, account = identity
    if command.run_id != message or command.generation != message:
        raise Conflict("turn_changed")
    if (method == "POST") != (command.expected_revision is None):
        raise ValueError("invalid_revision")
    if method != "POST" and command.approval_action_id:
        raise ValueError("unexpected_approval")
    args = db, tenant, user, command.session_id, message
    binding = await target(*args, new_input=method != "DELETE")
    body = {"request_id": command.request_id, "run_id": message, "generation": message}
    if steering_id:
        body["expected_revision"] = command.expected_revision
    if method != "DELETE":
        guard_capabilities(command.documents or command.images, command.approval_action_id)
        if not (command.text.strip() or command.images or command.documents or command.knowledge_references):
            raise ValueError("empty_steering")
        await assert_quota_available(tenant, account)
        body.update(await admit(app, command, tenant, user))
        body.update(text=command.text, replaces=command.replaces, files=[])
        if command.documents or command.images:
            body.update(await prepare_files(db, command, binding, user, steering_id))
        if command.approval_action_id:
            action = command.approval_action_id
            status = await approval_status(db, binding, user, message, action)
            if status != "pending":
                # A lost reply can be read even after the approval has settled.
                prior = await dispatch(app.steering_gateway, binding, "GET", {
                    "run_id": message, "request_id": command.request_id,
                })
                if prior.get("enterprise_approval_id") != action:
                    raise Conflict("approval_not_pending")
                # Let the Host compare the full command digest on a retry.
            body["enterprise_approval_id"] = action
        # Upload checks can outlive a membership or task. Never reroute to a successor.
        current = await target(*args, new_input=True)
        if current["kernel_session_id"] != binding["kernel_session_id"]:
            raise Conflict("turn_changed")
    receipt = await dispatch(app.steering_gateway, binding, method, body, steering_id)
    if command.approval_action_id and receipt.get("phase") in {"queued", "claimed", "incorporated"}:
        receipt["approval_status"] = await resolve_approval(
            app, binding, user, message, command.approval_action_id, db=db,
        )
    if receipt.get("approval_status") in {"changed", "unknown"} or (
            command.approval_action_id and not receipt.get("approval_status")):
        return await with_approval(receipt, db, binding, user, message)
    receipt.pop("enterprise_approval_id", None)
    return receipt
