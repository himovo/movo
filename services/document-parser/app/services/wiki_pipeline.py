"""Complete-document Wiki extraction, identity resolution, and publication."""

import json
import re
import unicodedata
from datetime import datetime, timezone
from typing import Any, Callable
from uuid import uuid4

from app.core.db import get_db
from app.services.wiki_candidates import eligible, merge_candidate
from app.services.wiki_document import generation_filter, load_chunks, ordered_segments, resolve_language
from app.services.wiki_llm import call_json
from app.services.wiki_prompts import CANDIDATE_SYSTEM, CITATION_SYSTEM, IDENTITY_SYSTEM, PAGE_SYSTEM, SUMMARY_SYSTEM, candidate_prompt
from app.services.wiki_store import PAGES, reconcile_document, remove_document
from app.services.wiki_tree import plan_tree
from app.services.wiki_progress import report as report_progress


def _key(value: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value).casefold())


def _identity(main_id: str, model_id: str, kind: str, candidate: dict[str, Any]) -> str:
    db = get_db()
    names = [candidate["name"], *candidate.get("aliases", [])]
    candidates = list(db[PAGES].find({"main_id": main_id, "kind": {"$in": ["entity", "concept"]}, "status": {"$in": ["active", "orphaned"]}}, {"_id": 1, "kind": 1, "title": 1, "aliases": 1, "description": 1}))
    nearby = [page for page in candidates if any(_key(a) == _key(b) or (_key(a) in _key(b) and len(_key(a)) >= 4) for a in names for b in [page.get("title", ""), *page.get("aliases", [])])]
    remaining = [page for page in candidates if page not in nearby]
    for group in (nearby, remaining):
        for start in range(0, len(group), 25):
            batch = group[start:start + 25]
            response = call_json(main_id, model_id, IDENTITY_SYSTEM, json.dumps({"candidate": {key: candidate[key] for key in ("kind", "name", "aliases", "description", "details")}, "existing": [{"id": page["_id"], "kind": page.get("kind"), "title": page.get("title"), "aliases": page.get("aliases", []), "description": page.get("description", "")} for page in batch]}, ensure_ascii=False))
            selected = str(response.get("existingId") or "")
            if selected in {str(page["_id"]) for page in batch}:
                return selected
    return f"wiki_{uuid4().hex}"


def _summarize(main_id: str, model_id: str, segments: list[list[dict[str, str]]], language: str,
               on_segment: Callable[[int, int], None] | None = None) -> str:
    summaries = []
    for index, segment in enumerate(segments):
        if on_segment:
            on_segment(index, len(segments))
        content = "\n\n".join(item["text"] for item in segment)
        result = call_json(main_id, model_id, SUMMARY_SYSTEM, f"Language: {language}\n<document_segment>\n{content}\n</document_segment>")
        summaries.append(str(result.get("summary") or "").strip())
    while len(summaries) > 1:
        next_level = []
        for start in range(0, len(summaries), 12):
            batch = summaries[start:start + 12]
            if len(batch) == 1:
                next_level.extend(batch)
                continue
            result = call_json(main_id, model_id, SUMMARY_SYSTEM, f"Language: {language}\nCombine these ordered document section summaries, retaining distinct facts:\n" + "\n\n".join(batch))
            next_level.append(str(result.get("summary") or "").strip())
        summaries = next_level
    return summaries[0] if summaries else ""


def _compose_page(main_id: str, model_id: str, candidate: dict[str, Any], chunks: list[dict[str, Any]], language: str,
                  granularity: str, document_title: str, document_summary: str) -> tuple[str, str] | None:
    cited = set(candidate["chunkIds"])
    content = [(str(chunk.get("chunk_id") or ""), str(chunk.get("text") or "")) for chunk in chunks if str(chunk.get("chunk_id") or "") in cited]
    batches: list[str] = []
    current: list[str] = []
    length = 0
    for chunk_id, text in content:
        for start in range(0, len(text), 18000):
            part = f"[{chunk_id}] {text[start:start + 18000]}"
            if length + len(part) > 22000 and current:
                batches.append("\n\n".join(current))
                current, length = [], 0
            current.append(part)
            length += len(part)
    if current:
        batches.append("\n\n".join(current))
    description = candidate["description"]
    body = ""
    publishable = True
    for batch in batches:
        result = call_json(main_id, model_id, PAGE_SYSTEM, json.dumps({"topic": {"kind": candidate["kind"], "name": candidate["name"], "aliases": candidate["aliases"]}, "language": language, "granularity": granularity, "documentTitle": document_title, "documentSummary": document_summary, "existingBody": body, "sourceChunks": batch}, ensure_ascii=False))
        body = str(result.get("body") or body).strip()
        description = str(result.get("description") or description).strip()
        publishable = result.get("publishable") is not False
    if not publishable:
        return None
    return description, body or candidate["details"]


def generate_wiki(main_id: str, document_id: str, generation_id: str, config: dict[str, Any]) -> int:
    db = get_db()
    document = db["knowledge_documents"].find_one({"_id": document_id, "main_id": main_id, "deleted_at": None, "active_generation_id": generation_filter(generation_id)})
    if not document or document.get("scope") == "personal":
        raise ValueError("Active organization document not found")
    wiki = dict(config.get("wiki") or {})
    if not wiki.get("enabled"):
        raise ValueError("Wiki is disabled")
    model_id = str(wiki.get("modelInstanceId") or "")
    granularity = str(wiki.get("granularity") or "standard")
    language = str(wiki.get("language") or "auto")
    chunks = load_chunks(main_id, document_id, generation_id)
    language = resolve_language(chunks, language)
    segments = ordered_segments(chunks)
    if not segments:
        raise ValueError("Document has no extractable text")
    report_progress(main_id, document_id, generation_id, "summarizing", 8)
    summary = _summarize(main_id, model_id, segments, language,
                         lambda index, count: report_progress(main_id, document_id, generation_id,
                                                              "summarizing", 8 + int(11 * index / count)))
    previous_topics = [{"kind": page.get("kind"), "name": page.get("title"),
                        "aliases": page.get("aliases", [])}
                       for page in db[PAGES].find({"main_id": main_id,
                                                   "sources.documentId": document_id,
                                                   "kind": {"$in": ["entity", "concept"]}},
                                                  {"kind": 1, "title": 1, "aliases": 1}).limit(100)]
    candidates: dict[tuple[str, str], dict[str, Any]] = {}
    for segment_index, segment in enumerate(segments):
        report_progress(main_id, document_id, generation_id, "extracting", 20 + int(15 * segment_index / len(segments)))
        text = "\n\n".join(f"[{item['id']}] {item['text']}" for item in segment)
        response = call_json(main_id, model_id, CANDIDATE_SYSTEM,
                             candidate_prompt(text, granularity, language,
                                              document_title=str(document.get("name") or ""),
                                              document_summary=summary, previous_topics=previous_topics))
        for field, kind in (("entities", "entity"), ("concepts", "concept")):
            for raw in response.get(field, []) if isinstance(response.get(field), list) else []:
                if isinstance(raw, dict):
                    merge_candidate(candidates, raw, kind, segment)
    for segment_index, segment in enumerate(segments):
        report_progress(main_id, document_id, generation_id, "citing", 36 + int(19 * segment_index / len(segments)))
        valid_ids = {item["id"] for item in segment}
        inventory = list(candidates.values())
        for start in range(0, max(1, len(inventory)), 40):
            batch = inventory[start:start + 40]
            reference = [{key: item[key] for key in ("kind", "name", "aliases", "description")} for item in batch]
            evidence = call_json(main_id, model_id, CITATION_SYSTEM, json.dumps({"candidates": reference, "chunks": segment}, ensure_ascii=False))
            mapping = evidence.get("citations") if isinstance(evidence.get("citations"), dict) else {}
            for entry in batch:
                raw_citations = mapping.get(entry["name"])
                cited = [value for value in raw_citations if isinstance(value, str) and value in valid_ids] if isinstance(raw_citations, list) else []
                entry["chunkIds"].update(cited)
            for raw in evidence.get("newCandidates", []) if isinstance(evidence.get("newCandidates"), list) else []:
                if not isinstance(raw, dict) or raw.get("kind") not in {"entity", "concept"}:
                    continue
                name = str(raw.get("name") or "").strip()
                raw_ids = raw.get("chunkIds")
                cited = [value for value in raw_ids if isinstance(value, str) and value in valid_ids] if isinstance(raw_ids, list) else []
                if not name or not cited:
                    continue
                merge_candidate(candidates, raw, str(raw["kind"]), segment)
                key = (str(raw["kind"]), _key(name))
                if key in candidates:
                    candidates[key]["chunkIds"].update(cited)
    pages: list[dict[str, Any]] = []
    candidate_list = list(candidates.values())
    for candidate_index, candidate in enumerate(candidate_list):
        if not candidate["chunkIds"] or not eligible(candidate, granularity, str(document.get("name") or "")):
            continue
        report_progress(main_id, document_id, generation_id, "writing", 56 + int(32 * candidate_index / max(1, len(candidate_list))))
        composed = _compose_page(main_id, model_id, candidate, chunks, language, granularity,
                                 str(document.get("name") or ""), summary[:1500])
        if composed is None:
            continue
        description, body = composed
        page_id = _identity(main_id, model_id, candidate["kind"], candidate)
        pages.append({"id": page_id, "kind": candidate["kind"], "title": candidate["name"], "aliases": candidate["aliases"], "links": [], "source": {"documentId": document_id, "generationId": generation_id, "documentTitle": str(document.get("name") or ""), "title": candidate["name"], "aliases": candidate["aliases"], "chunkIds": sorted(candidate["chunkIds"]), "description": description, "details": body}})
    summary_id = f"summary:{document_id}"
    title = str(document.get("name") or document.get("filename") or document_id)
    pages.append({"id": summary_id, "kind": "summary", "title": title, "aliases": [], "links": [page["id"] for page in pages], "source": {"documentId": document_id, "generationId": generation_id, "documentTitle": title, "title": title, "aliases": [], "chunkIds": [str(chunk.get("chunk_id") or "") for chunk in chunks], "description": summary[:500], "details": summary}})
    for page in pages:
        page["source"]["links"] = page["links"]
    active = db["knowledge_documents"].find_one({"_id": document_id, "main_id": main_id, "deleted_at": None})
    if not active or str(active.get("active_generation_id") or "") != generation_id:
        raise ValueError("Document generation changed during Wiki extraction")
    effective = db["knowledge_document_settings"].find_one({"main_id": main_id, "kind": "knowledge"}) or {}
    if not (effective.get("config") or {}).get("wiki", {}).get("enabled"):
        raise ValueError("Wiki was disabled during extraction")
    report_progress(main_id, document_id, generation_id, "publishing", 90)
    reconcile_document(main_id, document_id, generation_id, pages)
    report_progress(main_id, document_id, generation_id, "organizing", 95)
    plan_tree(main_id, model_id, [page["id"] for page in pages if page["kind"] in {"entity", "concept"}], language, strict=True)
    final_document = db["knowledge_documents"].find_one({"_id": document_id, "main_id": main_id, "deleted_at": None})
    if not final_document or str(final_document.get("active_generation_id") or "") != generation_id:
        remove_document(main_id, document_id)
        raise ValueError("Document changed during Wiki publication")
    db["knowledge_documents"].update_one(
        {"_id": document_id, "main_id": main_id, "active_generation_id": generation_filter(generation_id), "deleted_at": None},
        {"$set": {"wiki_status": "ready", "wiki_generation_id": generation_id,
                  "wiki_stage": "ready", "wiki_progress": 100,
                  "wiki_updated_at": datetime.now(timezone.utc), "wiki_error": ""}},
    )
    return len(pages)
