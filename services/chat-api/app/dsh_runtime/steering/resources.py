"""Authorized upload bytes stay outside task workspaces until Host claim."""

import asyncio
from uuid import NAMESPACE_URL, uuid5

from app.dsh_runtime.personal_inputs import planned_paths
from app.dsh_runtime.profile.store import MongoRuntimeProfileStore

from app.api.chat_attachments import LocalFile
from app.dsh_runtime.image_input import image_content_blocks
from app.dsh_runtime.personal_inputs import MAX_INPUT_BYTES, MAX_TURN_INPUT_BYTES
from app.enterprise_capabilities.artifacts.references import require_owned_artifact
from app.knowledge_references.admission import admit_references, reference_prompt
from app.utils.oss_uploader import AliyunOSSUploader


class LimitExceeded(ValueError):
    pass


async def admit(app, command, tenant, user):
    await app.require_topic_admission().require(main_id=tenant, user_id=user, text=command.text)
    refs = await admit_references(command.knowledge_references, main_id=tenant, user_id=user)
    return {"claim_references": [ref.model_dump() for ref in command.knowledge_references],
            "prompt_suffix": reference_prompt(refs), "references": [str(r.get("name", "")) for r in refs]}


async def prepare_files(db, command, binding, user, steering_id):
    tenant = binding["tenant_id"]
    planned = steering_id or str(uuid5(NAMESPACE_URL, "/".join((
        binding["kernel_session_id"], command.run_id, command.request_id,
    ))))
    vision = False
    if command.images:
        profile = await MongoRuntimeProfileStore().get(binding["profile_version"])
        vision = "vision" in profile.capabilities
    items = await files(db, command, tenant, user, vision=vision)
    group = f"steering/{planned}_v{(command.expected_revision or 0) + 1}"
    return {"planned_id": planned, "files": planned_paths(
        binding["conversation_id"], command.run_id, items, group,
    )}


async def files(db, command, tenant, user, *, vision=False):
    if len(command.documents) + len(command.images) > 20:
        raise LimitExceeded("attachments_limit")
    result = []
    total = 0
    for image, entries in ((False, command.documents), (True, command.images)):
        for item in entries:
            entry = require_owned_artifact(item.model_dump(), user_id=user)
            key = entry["object_path"]
            name = item.filename or ""
            if "/" in name or not name:
                raise ValueError("invalid_attachment")
            LocalFile(name=name, size=0)
            stored = await db.chat_uploads.find_one(
                {"_id": key, "main_id": tenant, "user_id": user, "filename": name}
            )
            if not stored:
                raise PermissionError("upload_unavailable")
            encoded = None
            if image and vision:
                block, = await image_content_blocks([entry], user_id=user)
                encoded = block.data["data"]
                size = len(encoded) // 4 * 3 - encoded.count("=")
            else:
                size = stored.get("size")
                if size is None:
                    # Legacy uploads have no recorded length. Never trust client sizes.
                    size = await asyncio.to_thread(lambda: len(AliyunOSSUploader().read_bytes(key)))
                if not 0 < size <= MAX_INPUT_BYTES:
                    raise LimitExceeded("attachment_too_large")
            total += size
            if total > MAX_TURN_INPUT_BYTES:
                raise LimitExceeded("attachments_limit")
            result.append({"filename": name, "object_path": key, "size": size,
                           **({"data": encoded} if encoded else {}),
                           "content_type": item.content_type or "application/octet-stream",
                           "relative_path": item.relative_path or name})
    return result
