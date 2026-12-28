"""Tenant-owned display metadata, independent of published skill packages."""
import unicodedata

from bson import BSON
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.services.skill_tag_changes import Change, Color, Operation, apply_change
from app.product.authorization import deny, profile, scoped

router = APIRouter()


class BusinessTag(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    name: str = Field(min_length=1, max_length=40)
    color: Color | None = None
    skillIds: list[str] = Field(max_length=20000)


class Catalog(BaseModel):
    revision: int = Field(ge=0, le=2**53 - 1)
    tags: list[BusinessTag] = Field(max_length=500)


def can_manage(user):
    return profile(user).get("full") and user.get("_limits", {}).get("skills") is None


@router.get("/business-tags")
async def read_tags(user: dict = Depends(get_current_admin_user)):
    tenant = str(user.get("main_id") or "default")
    db = get_db()
    doc = await db.skill_business_tags.find_one({"_id": tenant}) or {}
    visible = set(await db.skills.distinct("_id", scoped(user, "skills", {"main_id": tenant})))
    tags = []
    for tag in doc.get("tags", []):
        ids = [key for key in tag["skillIds"] if key in visible]
        if ids or can_manage(user):
            tags.append({**tag, "skillIds": ids})
    return {"revision": doc.get("revision", 0), "tags": tags, "editable": bool(can_manage(user))}


@router.put("/business-tags")
async def save_tags(payload: Catalog, user: dict = Depends(get_current_admin_user)):
    if not can_manage(user):
        deny()
    return await _persist(payload, user)


async def _persist(payload: Catalog, user: dict, operation=None, changed=None):
    tenant = str(user.get("main_id") or "default")
    db = get_db()
    names, keys, assigned = set(), set(), set()
    for tag in payload.tags:
        tag.name = tag.name.strip()
        name = unicodedata.normalize("NFKC", tag.name).casefold()
        if not name or name in names or tag.id in keys:
            raise HTTPException(422, "invalid_skill_tag")
        names.add(name)
        keys.add(tag.id)
        tag.skillIds = list(dict.fromkeys(tag.skillIds))
        if changed is None or tag.id in changed:
            assigned.update(tag.skillIds)
    data = payload.model_dump(exclude_none=True)
    if len(BSON.encode(data)) > 8 * 1024 * 1024:
        raise HTTPException(413, "skill_catalog_too_large")
    if assigned:
        valid = await db.skills.distinct("_id", {"main_id": tenant, "_id": {"$in": list(assigned)}})
        if assigned != set(valid):
            raise HTTPException(409, "skill_catalog_changed")
    update = {"$set": {"tags": data["tags"]}}
    if operation in {"assign", "members", "edit"}:
        update = {"$set": {
            f"tags.{i}": tag for i, tag in enumerate(data["tags"]) if tag["id"] in changed
        }}
    elif operation == "create":
        update = {"$push": {"tags": {"$each": data["tags"][:1], "$position": 0}}}
    elif operation == "delete":
        update = {"$pull": {"tags": {"id": {"$nin": list(keys)}}}}
    try:
        result = await db.skill_business_tags.update_one(
            {"_id": tenant, "revision": payload.revision},
            {**update, "$inc": {"revision": 1}},
            upsert=payload.revision == 0,
        )
    except DuplicateKeyError:
        raise HTTPException(409, "skill_catalog_changed") from None
    if not result.matched_count and result.upserted_id is None:
        raise HTTPException(409, "skill_catalog_changed")
    return {**data, "revision": payload.revision + 1, "editable": True}


@router.put("/business-tags/{operation}")
async def change_tags(operation: Operation, change: Change, user: dict = Depends(get_current_admin_user)):
    if not can_manage(user):
        deny()
    current = await read_tags(user)
    if change.revision != current["revision"]:
        raise HTTPException(409, "skill_catalog_changed")
    if operation == "create" and len(current["tags"]) >= 500:
        raise HTTPException(413, "skill_catalog_too_large")
    if operation in {"create", "edit"} and not change.name.strip():
        raise HTTPException(422, "invalid_skill_tag")
    if operation == "assign" and len(change.add) * len(change.skills) > 200000:
        raise HTTPException(413, "skill_catalog_too_large")
    changed = apply_change(current["tags"], operation, change)
    keys = {tag["id"] for tag in changed}
    saved = await _persist(Catalog(revision=change.revision, tags=current["tags"]), user, operation, keys)
    return {"revision": saved["revision"], "tags": [tag for tag in saved["tags"] if tag["id"] in keys]}
