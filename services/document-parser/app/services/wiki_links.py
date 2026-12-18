"""Derive Wiki navigation links from page text and document provenance."""

import re
from typing import Any

from app.core.db import get_db


def _mentions(text: str, name: str) -> bool:
    name = name.strip()
    if len(name) < 2:
        return False
    pattern = re.escape(name)
    if name[0].isascii() and name[0].isalnum():
        pattern = r"(?<![\w])" + pattern
    if name[-1].isascii() and name[-1].isalnum():
        pattern += r"(?![\w])"
    return re.search(pattern, text, re.I) is not None


def _linked_ids(page: dict[str, Any], pages: list[dict[str, Any]]) -> list[str]:
    source_ids = {source.get("documentId") for source in page.get("sources", [])}
    if page.get("kind") == "summary":
        return sorted(str(other["_id"]) for other in pages if other["_id"] != page["_id"]
                      and other.get("kind") in {"concept", "entity"}
                      and any(source.get("documentId") in source_ids for source in other.get("sources", [])))
    text = str(page.get("body") or "")
    return sorted(str(other["_id"]) for other in pages if other["_id"] != page["_id"]
                  and other.get("kind") in {"concept", "entity"}
                  and any(_mentions(text, str(name)) for name in [other.get("title", ""), *other.get("aliases", [])]))


def rebuild_links(main_id: str) -> None:
    collection = get_db().knowledge_wiki_pages
    pages = list(collection.find({"main_id": main_id, "status": "active", "kind": {"$ne": "index"}}))
    for page in pages:
        linked = _linked_ids(page, pages)
        if linked != page.get("links", []):
            collection.update_one({"_id": page["_id"], "main_id": main_id}, {"$set": {"links": linked}})
