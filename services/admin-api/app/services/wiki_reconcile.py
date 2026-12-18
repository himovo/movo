"""Remove deleted document claims from organization Wiki pages."""

from datetime import datetime, timezone

from app.core.db import get_db
from app.services.wiki_tree import reconcile_retired_pages
from app.services.wiki_links import rebuild_links


async def remove_document_sources(main_id: str, document_id: str) -> None:
    db = get_db()
    async for page in db.knowledge_wiki_pages.find({"main_id": main_id, "sources.documentId": document_id}):
        sources = [source for source in page.get("sources", []) if source.get("documentId") != document_id]
        await db.knowledge_wiki_revisions.insert_one({
            "main_id": main_id, "page_id": page["_id"], "reason": "document_deleted", "at": datetime.now(timezone.utc),
            "title": page.get("title"), "description": page.get("description"), "body": page.get("body"),
            "sources": page.get("sources", []), "links": page.get("links", []), "aliases": page.get("aliases", []),
        })
        patch = {"sources": sources, "aliases": sorted({alias for source in sources for alias in source.get("aliases", [])}), "status": "active" if sources else "orphaned", "updated_at": datetime.now(timezone.utc)}
        patch["body"] = "\n\n".join((f"### {source.get('documentTitle') or source.get('documentId')}\n\n" if len(sources) > 1 else "") + str(source.get("details") or source.get("description") or "") for source in sources)
        patch["description"] = str(sources[-1].get("description") or "") if sources else ""
        patch["manual_override"] = bool(page.get("manual_override"))
        if patch["manual_override"] and sources:
            for field in ("body", "description", "title", "aliases"):
                patch.pop(field, None)
            patch["review_required"] = True
        if sources and not patch["manual_override"]:
            patch["title"] = str(sources[-1].get("title") or page.get("title") or "")
        await db.knowledge_wiki_pages.update_one({"_id": page["_id"], "main_id": main_id}, {"$set": patch})
        if not sources:
            await db.knowledge_wiki_pages.update_many({"main_id": main_id, "links": page["_id"]}, {"$pull": {"links": page["_id"]}})
    pages = [item async for item in db.knowledge_wiki_pages.find({"main_id": main_id, "status": "active", "kind": {"$ne": "index"}}, {"_id": 1, "title": 1, "kind": 1}).sort([("kind", 1), ("title", 1)])]
    await rebuild_links(main_id)
    await reconcile_retired_pages(main_id)
    await db.knowledge_wiki_pages.update_one({"_id": f"index:{main_id}", "main_id": main_id}, {"$set": {"body": "\n".join(f"{item['kind']}: {item['title']}" for item in pages), "links": [item["_id"] for item in pages], "updated_at": datetime.now(timezone.utc)}})
