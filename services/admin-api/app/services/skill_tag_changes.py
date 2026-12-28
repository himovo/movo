"""Apply a single versioned operation to a tenant's tag catalog."""
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

Color = Literal["blue", "green", "violet", "amber", "rose", "cyan"]
Operation = Literal["create", "edit", "delete", "order", "assign", "members"]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    ids: list[str] = Field(default_factory=list, max_length=500)
    name: str = Field(default="", max_length=40)
    color: Color = "blue"
    skills: list[str] = Field(default_factory=list, max_length=20000)
    add: list[str] = Field(default_factory=list, max_length=20000)
    remove: list[str] = Field(default_factory=list, max_length=20000)


def apply_change(tags: list[dict], operation: Operation, change: Change):
    index = {tag["id"]: tag for tag in tags}
    ids = set(change.ids)
    if len(ids) != len(change.ids) or not ids.issubset(index):
        raise HTTPException(409, "skill_catalog_changed")
    if operation == "create":
        tags.insert(0, {"id": uuid4().hex, "name": change.name, "color": change.color,
                        "skillIds": change.skills})
        return tags[:1]
    if operation == "order":
        if ids != index.keys():
            raise HTTPException(409, "skill_catalog_changed")
        tags[:] = [index[key] for key in change.ids]
        return []
    if not ids or (operation != "assign" and len(ids) != 1):
        raise HTTPException(422, "invalid_skill_tag")
    tag = index[change.ids[0]]
    if operation == "delete":
        tags.remove(tag)
        return []
    if operation == "edit":
        tag.update(name=change.name, color=change.color)
        return [tag]
    if operation == "assign":
        targets = set(change.skills)
        if (not targets or set(change.add + change.remove) != ids
                or set(change.add).intersection(change.remove)):
            raise HTTPException(422, "invalid_assignment")
        additions = set(change.add)
        removals = set(change.remove)
    else:
        if set(change.add).intersection(change.remove):
            raise HTTPException(422, "invalid_assignment")
        additions = removals = ids
    for key in ids:
        row = index[key]
        add = change.skills if operation == "assign" else change.add
        remove = change.skills if operation == "assign" else change.remove
        removed = set(remove) if key in removals else set()
        members = dict.fromkeys(member for member in row["skillIds"] if member not in removed)
        if key in additions:
            members.update(dict.fromkeys(add))
        if len(members) > 20000:
            raise HTTPException(413, "skill_catalog_too_large")
        row["skillIds"] = list(members)
    return [index[key] for key in change.ids]
