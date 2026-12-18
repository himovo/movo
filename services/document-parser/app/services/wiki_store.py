"""Versioned Wiki storage and document contribution reconciliation."""

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from app.core.db import get_db
from app.services.wiki_links import rebuild_links
from app.services.wiki_tree import reconcile_tree
from app.services.generation_retention import protected_generations

PAGES = "knowledge_wiki_pages"
REVISIONS = "knowledge_wiki_revisions"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _snapshot(page: dict[str, Any], reason: str) -> None:
    get_db()[REVISIONS].insert_one({
        "_id": uuid4().hex, "main_id": page["main_id"], "page_id": page["_id"],
        "reason": reason, "at": _now(),
        "title": page.get("title"), "description": page.get("description"),
        "body": page.get("body"), "sources": page.get("sources", []),
        "links": page.get("links", []), "aliases": page.get("aliases", []),
    })


def _render(sources: list[dict[str, Any]]) -> str:
    multiple = len(sources) > 1
    return "\n\n".join((f"### {source.get('documentTitle') or source.get('documentId')}\n\n" if multiple else "") + str(source.get("details") or source.get("description") or "").strip() for source in sources if source.get("details") or source.get("description"))


def rebuild_index(main_id: str) -> None:
    db = get_db()
    pages = list(db[PAGES].find({"main_id": main_id, "status": "active", "kind": {"$ne": "index"}}, {"_id": 1, "title": 1, "kind": 1}).sort([("kind", 1), ("title", 1)]))
    page_id = f"index:{main_id}"
    current = db[PAGES].find_one({"_id": page_id})
    if current:
        _snapshot(current, "index_refresh")
    db[PAGES].update_one({"_id": page_id, "main_id": main_id}, {
        "$set": {"title": "Knowledge Wiki", "description": "Organization knowledge topic index", "body": "\n".join(f"{page['kind']}: {page['title']}" for page in pages), "links": [page["_id"] for page in pages], "status": "active", "updated_at": _now()},
        "$setOnInsert": {"_id": page_id, "main_id": main_id, "kind": "index", "aliases": [], "sources": [], "manual_override": False, "created_at": _now()},
    }, upsert=True)


def reconcile_document(main_id: str, document_id: str, generation_id: str, pages: list[dict[str, Any]]) -> None:
    """Install a complete generation, then retire stale document contributions."""
    db = get_db()
    collection = db[PAGES]
    incoming = {str(page["id"]): page for page in pages}
    retained = protected_generations(main_id, document_id) if generation_id else set()
    existing = list(collection.find({"main_id": main_id, "sources.documentId": document_id}))
    affected = {page["_id"]: page for page in existing}
    for page_id in incoming:
        page = collection.find_one({"_id": page_id, "main_id": main_id})
        if page:
            affected[page_id] = page
    for page_id, current in affected.items():
        source_list = [item for item in current.get("sources", []) if item.get("documentId") != document_id
                       or (str(item.get('generationId') or '') in retained
                           and str(item.get('generationId') or '') != generation_id)]
        incoming_page = incoming.get(page_id)
        if incoming_page:
            source_list.append(incoming_page["source"])
        _snapshot(current, "generation")
        patch: dict[str, Any] = {"sources": source_list, "links": sorted({link for source in source_list for link in source.get("links", [])}), "aliases": sorted({alias for source in source_list for alias in source.get("aliases", [])}), "updated_at": _now(), "status": "active" if source_list else "orphaned"}
        patch["body"] = _render(source_list)
        patch["description"] = str(source_list[-1].get("description") or "") if source_list else ""
        patch["manual_override"] = bool(current.get("manual_override"))
        if source_list:
            patch["title"] = str(source_list[-1].get("title") or current.get("title") or "")
        if incoming_page:
            patch["title"] = incoming_page["title"]
        if patch["manual_override"] and source_list:
            for field in ("body", "description", "title", "aliases"):
                patch.pop(field, None)
            patch["review_required"] = True
        collection.update_one({"_id": page_id, "main_id": main_id}, {"$set": patch})
    for page_id, page in incoming.items():
        if page_id in affected:
            continue
        source = page["source"]
        collection.insert_one({
            "_id": page_id, "main_id": main_id, "kind": page["kind"],
            "title": page["title"], "aliases": page.get("aliases", []),
            "description": source.get("description", ""), "body": _render([source]),
            "sources": [source], "links": page.get("links", []),
            "status": "active", "manual_override": False,
            "created_at": _now(), "updated_at": _now(),
        })
    collection.update_many(
        {"main_id": main_id, "links": {"$in": [page["_id"] for page in existing if page["_id"] not in incoming and len(page.get("sources", [])) <= 1]}},
        {"$pull": {"links": {"$in": [page["_id"] for page in existing if page["_id"] not in incoming and len(page.get("sources", [])) <= 1]}}},
    )
    rebuild_links(main_id)
    reconcile_tree(main_id)
    rebuild_index(main_id)


def remove_document(main_id: str, document_id: str) -> None:
    reconcile_document(main_id, document_id, "", [])
