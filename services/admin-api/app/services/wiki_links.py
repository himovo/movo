"""Refresh tenant Wiki links after administrative page changes."""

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


async def rebuild_links(main_id: str) -> None:
    db = get_db()
    pages = [page async for page in db.knowledge_wiki_pages.find({"main_id": main_id, "status": "active", "kind": {"$ne": "index"}})]
    for page in pages:
        source_ids = {source.get("documentId") for source in page.get("sources", [])}
        if page.get("kind") == "summary":
            linked = sorted(str(other["_id"]) for other in pages if other["_id"] != page["_id"]
                            and other.get("kind") in {"entity", "concept"}
                            and any(source.get("documentId") in source_ids for source in other.get("sources", [])))
        else:
            body = str(page.get("body") or "")
            linked = sorted(str(other["_id"]) for other in pages if other["_id"] != page["_id"]
                            and other.get("kind") in {"entity", "concept"}
                            and any(_mentions(body, str(name)) for name in [other.get("title", ""), *other.get("aliases", [])]))
        if linked != page.get("links", []):
            await db.knowledge_wiki_pages.update_one({"_id": page["_id"], "main_id": main_id}, {"$set": {"links": linked}})
