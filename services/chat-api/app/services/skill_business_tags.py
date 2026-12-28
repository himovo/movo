"""Project only visible organizational tags into the picker."""
from app.core.db import get_db


async def visible_tags(tenant: str, visible: set[str]):
    if not visible:
        return [], {}
    doc = await get_db().skill_business_tags.find_one({"_id": tenant}) or {}
    options, index = [], {}
    for tag in doc.get("tags", []):
        members = visible.intersection(f"org_skill:{key}" for key in tag["skillIds"])
        if not members:
            continue
        label = {"id": tag["id"], "name": tag["name"]}
        if tag.get("color"):
            label["color"] = tag["color"]
        options.append(label)
        for key in members:
            index.setdefault(key, []).append(label)
    return options, index
