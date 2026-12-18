"""Source-aware Wiki navigation tree over canonical Wiki pages."""

import json
import re
import unicodedata
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from app.core.db import get_db
from app.services.wiki_llm import call_json
from app.services.wiki_prompts import TREE_SYSTEM

NODES = "knowledge_wiki_nodes"


def _key(value: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value).casefold())


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _active_pages(main_id: str) -> list[dict[str, Any]]:
    return list(get_db().knowledge_wiki_pages.find({"main_id": main_id, "status": "active", "kind": {"$in": ["entity", "concept"]}}))


def _find_node(main_id: str, parent_id: str | None, title: str) -> dict[str, Any] | None:
    for node in get_db()[NODES].find({"main_id": main_id, "parent_id": parent_id, "status": "active"}):
        if _key(str(node.get("title") or "")) == _key(title):
            return node
    return None


def _upsert_page_node(main_id: str, page: dict[str, Any], parent_id: str | None, relation: str,
                      state: str = "planned", evidence_quote: str = "") -> str:
    nodes = get_db()[NODES]
    current = nodes.find_one({"main_id": main_id, "page_id": page["_id"], "status": "active"})
    if current:
        if current.get("placement_state") == "unplanned" and not current.get("manual_override"):
            nodes.update_one({"_id": current["_id"], "main_id": main_id}, {"$set": {
                "parent_id": parent_id, "relation_kind": relation,
                "placement_state": state, "evidence_quote": evidence_quote,
                "updated_at": _now(),
            }})
        return str(current["_id"])
    title = str(page.get("title") or "").strip()
    sibling = _find_node(main_id, parent_id, title)
    if sibling and not sibling.get("page_id"):
        nodes.update_one({"_id": sibling["_id"], "main_id": main_id}, {"$set": {
            "page_id": page["_id"], "title": title, "relation_kind": relation,
            "placement_state": state, "evidence_quote": evidence_quote,
            "updated_at": _now(),
        }})
        return str(sibling["_id"])
    node_id = uuid4().hex
    nodes.insert_one({"_id": node_id, "main_id": main_id, "parent_id": parent_id,
                      "page_id": page["_id"], "title": title, "relation_kind": relation,
                      "evidence_quote": evidence_quote,
                      "manual_override": False, "placement_state": state,
                      "status": "active", "sort_order": 0,
                      "created_at": _now(), "updated_at": _now()})
    return node_id


def _upsert_category(main_id: str, parent_id: str | None, title: str) -> str:
    sibling = _find_node(main_id, parent_id, title)
    if sibling:
        return str(sibling["_id"])
    node_id = uuid4().hex
    get_db()[NODES].insert_one({"_id": node_id, "main_id": main_id,
                                "parent_id": parent_id, "page_id": None, "title": title,
                                "relation_kind": "navigation", "manual_override": False,
                                "placement_state": "planned", "status": "active", "sort_order": 0,
                                "created_at": _now(), "updated_at": _now()})
    return node_id


def plan_tree(main_id: str, model_id: str, new_page_ids: list[str], language: str, *, strict: bool = False) -> None:
    """Place new pages once; preserve stable and manually curated placements."""
    if not new_page_ids:
        return
    pages = _active_pages(main_id)
    by_id = {str(page["_id"]): page for page in pages}
    pending = []
    for page_id in dict.fromkeys(new_page_ids):
        if page_id not in by_id:
            continue
        node = get_db()[NODES].find_one({"main_id": main_id, "page_id": page_id, "status": "active"})
        if not node or (node.get("placement_state") == "unplanned" and not node.get("manual_override")):
            pending.append(by_id[page_id])
    if not pending:
        return
    existing = list(get_db()[NODES].find({"main_id": main_id, "status": "active"},
                                             {"_id": 1, "parent_id": 1, "page_id": 1, "title": 1}))
    assignments: dict[str, dict[str, Any]] = {}
    for start in range(0, len(pending), 30):
        group = pending[start:start + 30]
        group_ids = {str(page["_id"]) for page in group}
        names = " ".join(str(page.get("title") or "") for page in group).casefold()
        related = sorted((page for page in pages if page not in group),
                         key=lambda page: sum(1 for character in str(page.get("title") or "").casefold()
                                              if character.strip() and character in names), reverse=True)[:170]
        inventory = [{"id": str(page["_id"]), "title": page.get("title", ""),
                      "kind": page.get("kind"), "description": str(page.get("description") or "")[:180],
                      "evidence": str(page.get("body") or "")[:350]}
                     for page in [*group, *related]]
        payload = {"language": language,
                   "newPageIds": [str(page["_id"]) for page in group],
                   "pages": inventory, "existingNodes": existing[:200]}
        try:
            result = call_json(main_id, model_id, TREE_SYSTEM, json.dumps(payload, ensure_ascii=False))
        except Exception:
            if strict:
                raise
            result = {"assignments": []}
        for raw in result.get("assignments", []) if isinstance(result.get("assignments"), list) else []:
            if isinstance(raw, dict) and str(raw.get("pageId")) in group_ids:
                assignments[str(raw["pageId"])] = raw
        if strict and not group_ids.issubset(assignments):
            raise ValueError("Wiki tree planner omitted pages")

    def place(page_id: str, trail: set[str]) -> str:
        page = by_id[page_id]
        existing_node = get_db()[NODES].find_one({"main_id": main_id, "page_id": page_id, "status": "active"})
        if existing_node and existing_node.get("placement_state") != "unplanned":
            return str(existing_node["_id"])
        if page_id in trail:
            return _upsert_page_node(main_id, page, None, "navigation", "unplanned")
        assignment = assignments.get(page_id, {})
        ancestors = assignment.get("ancestors") if isinstance(assignment.get("ancestors"), list) else []
        parent_id = None
        for ancestor in ancestors[:4]:
            if not isinstance(ancestor, dict):
                continue
            ancestor_page_id = str(ancestor.get("pageId") or "")
            title = str(ancestor.get("title") or "").strip()[:250]
            if ancestor_page_id in trail or ancestor_page_id == page_id:
                continue
            if ancestor_page_id and ancestor_page_id in by_id:
                parent_id = place(ancestor_page_id, trail | {page_id})
            elif title:
                parent_id = _upsert_category(main_id, parent_id, title)
        relation = str(assignment.get("relation") or "navigation")
        if relation not in {"type_of", "subtopic", "navigation"}:
            relation = "navigation"
        quote = str(assignment.get("evidenceQuote") or "").strip()
        if relation == "type_of":
            parent = get_db()[NODES].find_one({"_id": parent_id, "main_id": main_id}) if parent_id else None
            if not parent or not parent.get("page_id") or not quote or quote not in str(page.get("body") or ""):
                relation = "subtopic"
                quote = ""
        else:
            quote = ""
        state = "planned" if page_id in assignments else "unplanned"
        return _upsert_page_node(main_id, page, parent_id, relation, state, quote)

    for page in pending:
        place(str(page["_id"]), set())


def reconcile_tree(main_id: str) -> None:
    """Remove retired page nodes and collapse empty automatic categories."""
    db = get_db()
    nodes = db[NODES]
    active = {str(page["_id"]) for page in _active_pages(main_id)}
    for node in list(nodes.find({"main_id": main_id, "status": "active", "page_id": {"$ne": None}})):
        if str(node.get("page_id")) in active:
            page = db.knowledge_wiki_pages.find_one({"_id": node["page_id"], "main_id": main_id}, {"title": 1})
            if page and page.get("title") != node.get("title"):
                nodes.update_one({"_id": node["_id"], "main_id": main_id},
                                 {"$set": {"title": page.get("title", ""), "updated_at": _now()}})
            continue
        children = list(nodes.find({"main_id": main_id, "status": "active", "parent_id": node["_id"]}))
        for child in children:
            nodes.update_one({"_id": child["_id"], "main_id": main_id},
                             {"$set": {"parent_id": node.get("parent_id"), "updated_at": _now()}})
        nodes.update_one({"_id": node["_id"], "main_id": main_id},
                         {"$set": {"status": "retired", "updated_at": _now()}})
    changed = True
    while changed:
        changed = False
        for node in list(nodes.find({"main_id": main_id, "status": "active", "page_id": None, "manual_override": False})):
            if not nodes.find_one({"main_id": main_id, "status": "active", "parent_id": node["_id"]}):
                nodes.update_one({"_id": node["_id"], "main_id": main_id},
                                 {"$set": {"status": "retired", "updated_at": _now()}})
                changed = True
