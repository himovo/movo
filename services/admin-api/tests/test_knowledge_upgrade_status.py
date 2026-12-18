from app.services.knowledge_upgrade_status import upgrade_status


def test_legacy_document_remains_ready_during_rebuild_and_failure():
    document = {"status": "indexed"}
    assert upgrade_status(document) == "ready_legacy"
    document.update(pending_generation_id="new", parse_status="running")
    assert upgrade_status(document) == "rebuilding"
    document["index_status"] = "failed"
    assert upgrade_status(document) == "rebuild_failed"
    document.update(pending_generation_id="", active_generation_id="new", index_status="succeeded")
    assert upgrade_status(document) == "ready_new"
