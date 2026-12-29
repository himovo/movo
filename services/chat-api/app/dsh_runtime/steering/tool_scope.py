"""Grant a turn-local resource handle. Only the Host can activate it after user/message."""

from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from app.enterprise_capabilities.artifacts.references import require_owned_artifact
from app.knowledge_references.admission import admit_references


class Upload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    object_path: str = Field(min_length=1, max_length=2048)
    filename: str = Field(min_length=1, max_length=255)
    content_type: str = Field(max_length=256)
    size: int = Field(gt=0, le=50 * 1024 ** 2)


async def grant(db, body, tenant, user, binding=None, *, recheck=None):
    bundle = {"user": user, "id": body.steering_id, "revision": body.revision, "documents": [], "images": [],
              "references": [ref.model_dump() for ref in body.knowledge_references]}
    items = []
    for upload in body.uploads:
        item = require_owned_artifact(upload.model_dump(), user_id=user)
        if not await db.chat_uploads.find_one({
            "_id": item["object_path"], "main_id": tenant, "user_id": user, "filename": upload.filename,
        }, {"_id": 1}):
            raise PermissionError("upload_unavailable")
        items.append(item)
    if binding and items:
        from app.dsh_runtime.personal_inputs import stage_personal_inputs
        items = await stage_personal_inputs(
            {**binding, "user_id": user}, body.run_id, items,
            subpath=f"steering/{body.steering_id}_v{body.revision}",
            recheck=recheck,
        )
    for item in items:
        bundle["images" if item["content_type"].startswith("image/") else "documents"].append(item)
    handle = uuid4().hex
    result = await db.agent_kernel_bindings.update_one({
        "kernel_session_id": body.session_id, "tenant_id": tenant, "current": True,
        "active_turn.message_id": body.run_id, "active_turn.status": "running",
    }, {"$set": {f"active_turn.steering_resources.{handle}": bundle}})
    if not result.matched_count:
        raise PermissionError("turn_changed")
    return {"resource_handle": handle}


async def extend_context(context, turn, handles, claims):
    """Never mutate shared policy or silently truncate earlier user attachments."""
    resources = turn.get("steering_resources") or {}
    references = []
    for key in dict.fromkeys(handles):
        bundle = resources.get(key)
        if not bundle or bundle["user"] != claims.user_id:
            raise PermissionError("steering_resource_expired")
        references.extend(bundle["references"])
        for name in ("documents", "images"):
            if bundle[name]:
                context[name] = [*(context.get(name) or []), *bundle[name]]
    if references:
        refs = await admit_references(references, main_id=claims.tenant_id, user_id=claims.user_id)
        context["knowledge_references"] = [*(context.get("knowledge_references") or []), *refs]


def delivery_version(turn, handles, claims):
    if not handles:
        return {}
    resources = turn.get("steering_resources") or {}
    for key in handles:
        if (resources.get(key) or {}).get("user") != claims.user_id:
            raise PermissionError("steering_resource_expired")
    return {"steering_version": handles[-1]}
