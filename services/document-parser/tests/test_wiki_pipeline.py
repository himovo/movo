import json
import re
from pathlib import Path

import pytest

mongomock = pytest.importorskip("mongomock")

from app.core import db as db_module
from app.services import wiki_pipeline, wiki_store, wiki_tree
from app.services.wiki_prompts import CANDIDATE_SYSTEM, CITATION_SYSTEM, IDENTITY_SYSTEM, PAGE_SYSTEM, SUMMARY_SYSTEM, TREE_SYSTEM
from app.services.wiki_evidence import source_units


def _fake_model(_main_id, _model_id, system, user, **_kwargs):
    if system == SUMMARY_SYSTEM:
        return {"title": "Knowledge document", "summary": "The document describes MOVO knowledge features and validation."}
    if system == CANDIDATE_SYSTEM:
        segment = user.split("<document_segment>\n", 1)[1].split("\n</document_segment>", 1)[0]
        quotes = []
        for block in re.split(r"\n\n(?=\[[^\]]+\] )", segment):
            match = re.match(r"\[([^\]]+)\] ([\s\S]*)", block)
            if match:
                quotes.extend({"chunkId": match.group(1), "quote": unit}
                              for _start, _end, unit in source_units(match.group(2)))
        return {"entities": [{"name": "MOVO", "aliases": [], "description": "MOVO is the knowledge system described by the document.", "details": "MOVO organizes knowledge documents.", "role": "major", "evidenceQuotes": quotes[:3]}], "concepts": []}
    if system == CITATION_SYSTEM:
        payload = json.loads(user)
        return {"citations": {"MOVO": [item["id"] for item in payload["chunks"]]}, "newCandidates": []}
    if system == IDENTITY_SYSTEM:
        existing = json.loads(user)["existing"]
        return {"existingId": existing[0]["id"] if existing else ""}
    if system == PAGE_SYSTEM:
        return {"description": "MOVO is the knowledge system described by the document.", "body": "Source-grounded MOVO page content.", "publishable": True}
    if system == TREE_SYSTEM:
        return {"assignments": [{"pageId": page_id, "ancestors": [], "relation": "navigation"}
                                for page_id in json.loads(user)["newPageIds"]]}
    raise AssertionError("Unexpected model prompt")


def test_real_repository_documents_merge_relearn_and_delete(monkeypatch) -> None:
    db = mongomock.MongoClient().wiki_validation
    monkeypatch.setattr(db_module, "_db", db)
    monkeypatch.setattr(wiki_pipeline, "call_json", _fake_model)
    monkeypatch.setattr(wiki_tree, "call_json", _fake_model)
    root = Path(__file__).resolve().parents[3]
    files = [
        root / "docs/knowledge-rag-upgrade-plan.md",
        root / "docs/knowledge-wiki-implementation.md",
        root / "README.md",
    ]
    config = {"wiki": {"enabled": True, "modelInstanceId": "mock", "granularity": "standard", "language": "auto"}}
    db.knowledge_document_settings.insert_one({"main_id": "validation", "kind": "knowledge", "config": config})
    for index, path in enumerate(files):
        content = path.read_text(encoding="utf-8")
        assert content
        document_id = f"document_{index}"
        db.knowledge_documents.insert_one({"_id": document_id, "main_id": "validation", "name": path.name, "scope": "organization", "status": "indexed", "deleted_at": None, "active_generation_id": "g1"})
        pieces = [content[start:start + 1500] for start in range(0, len(content), 1500)]
        db.knowledge_document_chunks.insert_many([{"_id": f"{document_id}:raw:{position}", "main_id": "validation", "document_id": document_id, "chunk_stage": "raw", "generation_id": "g1", "chunk_id": f"chunk_{position}", "ordinal": position, "text": text, "deleted_at": None} for position, text in enumerate(pieces)])
        assert wiki_pipeline.generate_wiki("validation", document_id, "g1", config) == 2

    topic = db.knowledge_wiki_pages.find_one({"main_id": "validation", "kind": "entity", "status": "active"})
    assert topic is not None and len(topic["sources"]) == 3
    assert db.knowledge_wiki_pages.count_documents({"main_id": "validation", "kind": "entity", "status": "active"}) == 1
    assert db.knowledge_wiki_pages.find_one({"_id": "index:validation"})["links"]

    db.knowledge_documents.update_one({"_id": "document_0"}, {"$set": {"active_generation_id": "g2"}})
    db.knowledge_document_chunks.insert_one({"_id": "document_0:raw:new", "main_id": "validation", "document_id": "document_0", "chunk_stage": "raw", "generation_id": "g2", "chunk_id": "chunk_new", "ordinal": 0, "text": "MOVO revised source text. MOVO remains a knowledge platform.", "deleted_at": None})
    wiki_pipeline.generate_wiki("validation", "document_0", "g2", config)
    topic = db.knowledge_wiki_pages.find_one({"main_id": "validation", "kind": "entity", "status": "active"})
    updated = next(source for source in topic["sources"] if source["documentId"] == "document_0")
    assert updated["generationId"] == "g2" and updated["chunkIds"] == ["chunk_new"]

    wiki_store.remove_document("validation", "document_1")
    topic = db.knowledge_wiki_pages.find_one({"main_id": "validation", "kind": "entity", "status": "active"})
    assert len(topic["sources"]) == 2
    assert db.knowledge_wiki_revisions.count_documents({"main_id": "validation"}) > 0


def test_identity_can_reuse_exact_subject_across_entity_and_concept_labels(monkeypatch) -> None:
    db = mongomock.MongoClient().wiki_identity
    monkeypatch.setattr(db_module, "_db", db)
    db.knowledge_wiki_pages.insert_one({"_id": "existing", "main_id": "validation", "kind": "entity",
                                        "status": "active", "title": "MOVO", "aliases": [],
                                        "description": "The MOVO platform."})

    def identify(_main_id, _model_id, system, user, **_kwargs):
        assert system == IDENTITY_SYSTEM
        payload = json.loads(user)
        assert payload["candidate"]["kind"] == "concept"
        assert payload["existing"][0]["kind"] == "entity"
        return {"existingId": "existing"}

    monkeypatch.setattr(wiki_pipeline, "call_json", identify)
    candidate = {"kind": "concept", "name": "MOVO", "aliases": [],
                 "description": "The MOVO platform.", "details": "MOVO is a platform."}
    assert wiki_pipeline._identity("validation", "model", "concept", candidate) == "existing"


def test_page_composition_rejects_incidental_candidate_without_publishing(monkeypatch) -> None:
    calls = []

    def model(_main_id, _model_id, system, user, **_kwargs):
        assert system == PAGE_SYSTEM
        payload = json.loads(user)
        calls.append(payload)
        return {"description": "An incidental integration.", "body": "", "publishable": False}

    monkeypatch.setattr(wiki_pipeline, "call_json", model)
    candidate = {"kind": "entity", "name": "Example Chat", "aliases": [],
                 "description": "An incidental integration.", "details": "A passing mention.",
                 "chunkIds": {"chunk_1"}}
    chunks = [{"chunk_id": "chunk_1", "text": "The product supports Example Chat."}]
    assert wiki_pipeline._compose_page("tenant", "model", candidate, chunks, "en", "standard",
                                       "Product guide", "The guide covers the product.") is None
    assert calls[0]["granularity"] == "standard"
    assert calls[0]["documentTitle"] == "Product guide"
    assert "chunk_1" in calls[0]["sourceChunks"]


def test_legacy_document_without_active_generation_id_generates_wiki(monkeypatch) -> None:
    db = mongomock.MongoClient().wiki_legacy
    monkeypatch.setattr(db_module, "_db", db)
    monkeypatch.setattr(wiki_pipeline, "call_json", _fake_model)
    monkeypatch.setattr(wiki_tree, "call_json", _fake_model)
    config = {"wiki": {"enabled": True, "modelInstanceId": "mock", "granularity": "standard", "language": "auto"}}
    db.knowledge_document_settings.insert_one({"main_id": "validation", "kind": "knowledge", "config": config})
    db.knowledge_documents.insert_one({
        "_id": "legacy_doc", "main_id": "validation", "name": "MOVO开源智能体介绍",
        "scope": "organization", "status": "indexed", "deleted_at": None, "wiki_status": "running",
    })
    db.knowledge_document_chunks.insert_one({
        "_id": "legacy_doc:raw:0", "main_id": "validation", "document_id": "legacy_doc",
        "chunk_stage": "raw", "chunk_id": "chunk_0", "ordinal": 0,
        "text": "MOVO is an open-source multi-agent platform for knowledge workflows. MOVO organizes enterprise knowledge documents.", "deleted_at": None,
    })

    assert wiki_pipeline.generate_wiki("validation", "legacy_doc", "", config) == 2

    document = db.knowledge_documents.find_one({"_id": "legacy_doc"})
    assert document["wiki_status"] == "ready"
    assert document["wiki_generation_id"] == ""
    assert document["wiki_progress"] == 100
    assert document["wiki_error"] == ""
