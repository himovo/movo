"""Filter selectable skills without changing runtime metadata."""
from .workflow import _matches_skill_keyword, _safe_bool, _selectable_skill_item, _skill_source_scope

TYPES = {"ordinary", "expert_package", "workflow", "writing_style"}


def matching_skills(skills, allowed_organization_ids, by_skill, *, source_scope, keyword, skill_type, tag_ids):
    seen: set[str] = set()
    for skill in skills:
        if not isinstance(skill, dict):
            continue
        if not _safe_bool(skill.get("enabled"), _safe_bool(skill.get("is_active"), True)):
            continue
        skill_id = str(skill.get("id") or skill.get("_id") or "").strip()
        if not skill_id or skill_id in seen:
            continue
        current_scope = _skill_source_scope(skill)
        if current_scope == "organization" and skill_id not in allowed_organization_ids:
            continue
        if source_scope != "all" and current_scope != source_scope:
            continue
        if not _matches_skill_keyword(skill, keyword):
            continue
        item = _selectable_skill_item(skill)
        if current_scope == "organization":
            item["businessTags"] = by_skill.get(skill_id, [])
            source_tags = skill.get("tags") or []
            if len(source_tags) >= 2 and source_tags[0] == "organization" and source_tags[1] in TYPES:
                item["type"] = source_tags[1]
        if skill_type and item["type"] != skill_type:
            continue
        if tag_ids and not any(tag["id"] in tag_ids for tag in item.get("businessTags", [])):
            continue
        seen.add(skill_id)
        yield skill, item
