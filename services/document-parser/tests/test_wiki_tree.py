import json

import pytest

mongomock = pytest.importorskip("mongomock")

from app.core import db as db_module
from app.services import wiki_tree, wiki_links, wiki_store


@pytest.fixture
def wiki_db(monkeypatch):
    db = mongomock.MongoClient().wiki_tree_test
    monkeypatch.setattr(db_module, "_db", db)
    return db


def _page(page_id, title, kind="concept", body="", document="doc-1"):
    return {"_id": page_id, "main_id": "tenant", "kind": kind, "title": title,
            "description": title, "body": body, "aliases": [], "links": [],
            "sources": [{"documentId": document, "generationId": "g1", "chunkIds": ["chunk-1"],
                         "description": title, "details": body}], "status": "active"}


def test_tree_uses_readable_page_nodes_and_preserves_relation_boundary(wiki_db, monkeypatch):
    wiki_db.knowledge_wiki_pages.insert_many([
        _page("invoice", "Invoice", body="An invoice records a purchase."),
        _page("vat", "VAT Invoice", body="A VAT Invoice is a type of Invoice."),
        _page("verify", "Invoice Verification", body="Invoice Verification checks an Invoice."),
    ])

    def model(_main_id, _model_id, system, user, **_kwargs):
        assert system == wiki_tree.TREE_SYSTEM
        payload = json.loads(user)
        assert set(payload["newPageIds"]) == {"invoice", "vat", "verify"}
        return {"assignments": [
            {"pageId": "invoice", "ancestors": [{"title": "Finance"}], "relation": "navigation"},
            {"pageId": "vat", "ancestors": [{"title": "Finance"}, {"pageId": "invoice", "title": "Invoice"}],
             "relation": "type_of", "evidenceQuote": "is a type of Invoice"},
            {"pageId": "verify", "ancestors": [{"title": "Finance"}, {"pageId": "invoice", "title": "Invoice"}],
             "relation": "subtopic"},
        ]}

    monkeypatch.setattr(wiki_tree, "call_json", model)
    wiki_tree.plan_tree("tenant", "model", ["invoice", "vat", "verify"], "en", strict=True)
    nodes = {node.get("page_id") or node["title"]: node for node in wiki_db.knowledge_wiki_nodes.find({"status": "active"})}
    assert len(nodes) == 4
    assert nodes["invoice"]["parent_id"] == nodes["Finance"]["_id"]
    assert nodes["vat"]["parent_id"] == nodes["invoice"]["_id"]
    assert nodes["vat"]["relation_kind"] == "type_of"
    assert nodes["verify"]["parent_id"] == nodes["invoice"]["_id"]
    assert nodes["verify"]["relation_kind"] == "subtopic"

    wiki_db.knowledge_wiki_nodes.update_one({"page_id": "vat"}, {"$set": {"manual_override": True, "parent_id": None}})
    wiki_tree.plan_tree("tenant", "model", ["vat"], "en", strict=True)
    assert wiki_db.knowledge_wiki_nodes.find_one({"page_id": "vat"})["parent_id"] is None


def test_tree_reparents_children_when_source_page_retires(wiki_db):
    wiki_db.knowledge_wiki_pages.insert_many([_page("invoice", "Invoice"), _page("verify", "Verification")])
    wiki_db.knowledge_wiki_nodes.insert_many([
        {"_id": "category", "main_id": "tenant", "parent_id": None, "page_id": None,
         "title": "Finance", "status": "active", "manual_override": False},
        {"_id": "invoice-node", "main_id": "tenant", "parent_id": "category", "page_id": "invoice",
         "title": "Invoice", "status": "active", "manual_override": False},
        {"_id": "verify-node", "main_id": "tenant", "parent_id": "invoice-node", "page_id": "verify",
         "title": "Verification", "status": "active", "manual_override": False},
    ])
    wiki_db.knowledge_wiki_pages.update_one({"_id": "invoice"}, {"$set": {"status": "orphaned"}})
    wiki_tree.reconcile_tree("tenant")
    assert wiki_db.knowledge_wiki_nodes.find_one({"_id": "invoice-node"})["status"] == "retired"
    assert wiki_db.knowledge_wiki_nodes.find_one({"_id": "verify-node"})["parent_id"] == "category"


def test_links_require_textual_mention_instead_of_shared_document(wiki_db):
    wiki_db.knowledge_wiki_pages.insert_many([
        _page("invoice", "Invoice", body="Invoice Verification checks invoices."),
        _page("verify", "Invoice Verification", body="Check a submitted document."),
        _page("policy", "Travel Policy", body="Unrelated text."),
        _page("summary", "Document Summary", kind="summary", body="Overview."),
    ])
    wiki_links.rebuild_links("tenant")
    assert wiki_db.knowledge_wiki_pages.find_one({"_id": "invoice"})["links"] == ["verify"]
    assert wiki_db.knowledge_wiki_pages.find_one({"_id": "verify"})["links"] == []
    assert set(wiki_db.knowledge_wiki_pages.find_one({"_id": "summary"})["links"]) == {"invoice", "verify", "policy"}


def test_relearn_keeps_manual_page_and_marks_review(wiki_db):
    wiki_db.knowledge_wiki_pages.insert_one({**_page("invoice", "Invoice", body="Manual body"),
                                               "manual_override": True})
    generated = {"id": "invoice", "kind": "concept", "title": "Invoice",
                 "source": {"documentId": "doc-1", "generationId": "g2", "title": "Invoice",
                            "description": "New model summary", "details": "New model body", "chunkIds": ["chunk-2"], "links": []}}
    wiki_store.reconcile_document("tenant", "doc-1", "g2", [generated])
    page = wiki_db.knowledge_wiki_pages.find_one({"_id": "invoice"})
    assert page["body"] == "Manual body"
    assert page["manual_override"] is True and page["review_required"] is True
    assert page["sources"][0]["generationId"] == "g2"


def test_strict_tree_planning_rejects_missing_assignments(wiki_db, monkeypatch):
    wiki_db.knowledge_wiki_pages.insert_one(_page("invoice", "Invoice"))
    monkeypatch.setattr(wiki_tree, "call_json", lambda *_args, **_kwargs: {"assignments": []})
    with pytest.raises(ValueError, match="omitted pages"):
        wiki_tree.plan_tree("tenant", "model", ["invoice"], "en", strict=True)
