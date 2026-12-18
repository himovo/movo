"""Tenant and document permission checked Wiki search for Agent context."""

import re
from typing import Any

from app.core.db import get_db
from app.enterprise_capabilities.knowledge.document_reader import _resolve_document


async def search_wiki(*, tenant_id: str, user_id: str, query: str, knowledge_base_ids: list[str], limit: int = 5, document_ids: set[str] | None = None) -> list[dict[str, Any]]:
    db = get_db()
    settings = await db.knowledge_document_settings.find_one({"main_id": tenant_id, "kind": "knowledge"}) or {}
    if not (settings.get("config") or {}).get("retrieval", {}).get("wikiEnabled", False):
        return []
    page_ref = query[5:].strip() if query.startswith("wiki:") else ""
    page_id, _, offset_text = page_ref.rpartition("@") if "@" in page_ref else (page_ref, "", "")
    offset = int(offset_text) if offset_text.isdigit() else 0
    if page_id:
        page = await db.knowledge_wiki_pages.find_one({"_id": page_id, "main_id": tenant_id, "status": "active"})
        pages = [page] if page else []
    else:
        pages = None
    terms = [term for term in re.split(r"\W+", query) if len(term) >= 2][:8]
    cjk = re.findall(r"[\u3400-\u9fff]{2,}", query)
    terms.extend(group[index:index + 2] for group in cjk for index in range(len(group) - 1))
    terms = list(dict.fromkeys(terms))[:16]
    if not terms:
        terms = [query[:100]]
    selector = {"main_id": tenant_id, "status": "active", "$or": [{"title": {"$regex": re.escape(term), "$options": "i"}} for term in terms] + [{"aliases": {"$regex": re.escape(term), "$options": "i"}} for term in terms] + [{"sources.details": {"$regex": re.escape(term), "$options": "i"}} for term in terms]}
    if document_ids is not None:
        selector["sources.documentId"] = {"$in": list(document_ids)}
    output: list[dict[str, Any]] = []
    if pages is None:
        pages = [item async for item in db.knowledge_wiki_pages.find(selector).limit(100)]
        def rank(item: dict[str, Any]) -> int:
            title = str(item.get("title") or "").casefold()
            aliases = " ".join(str(alias) for alias in item.get("aliases", [])).casefold()
            return sum(len(term) * (4 if term.casefold() in title else 2 if term.casefold() in aliases else 0) for term in terms)
        pages.sort(key=rank, reverse=True)
    for page in pages:
        from app.product.derived_knowledge import allowed as derived_allowed
        if not await derived_allowed(tenant_id, user_id, 'wiki', str(page['_id'])):
            continue
        allowed = []
        for source in page.get("sources", []):
            document_id = str(source.get("documentId") or "")
            if document_ids is not None and document_id not in document_ids:
                continue
            if not document_id:
                continue
            try:
                document = await _resolve_document(tenant_id=tenant_id, user_id=user_id, scope="organization", source_id=document_id, require_parsed=False)
            except Exception:
                continue
            if knowledge_base_ids and str(document.get("knowledge_base_id") or "") not in knowledge_base_ids:
                continue
            if str(document.get("active_generation_id") or "") != str(source.get("generationId") or ""):
                continue
            if str(document.get('wiki_generation_id') or document.get('active_generation_id') or '') != str(source.get('generationId') or ''):
                continue
            allowed.append(source)
        if not allowed:
            continue
        page = {**page, 'title': str(allowed[-1].get('title') or page.get('title') or '')}
        body = "\n\n".join(str(item.get("details") or "") for item in allowed)
        start = offset if page_id else 0
        width = 8000 if page_id else 2000
        next_offset = start + width
        output.append({"id": page["_id"], "kind": page.get("kind"), "title": page.get("title"), "description": allowed[-1].get("description", ""), "body": body[start:next_offset], "bodyLength": len(body), "offset": start, "hasMore": next_offset < len(body), "nextQuery": f"wiki:{page['_id']}@{next_offset}" if next_offset < len(body) else "", "sources": [{"documentId": item.get("documentId"), "chunkIds": item.get("chunkIds", []), "generationId": str(item.get("generationId") or "")} for item in allowed], "links": page.get("links", [])})
        if len(output) >= limit:
            break
    return output
