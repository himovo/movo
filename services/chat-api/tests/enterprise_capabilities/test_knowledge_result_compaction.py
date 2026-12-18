import json

from app.enterprise_capabilities.tools.result_compaction import compact_tool_result


def test_oversized_knowledge_result_keeps_citable_passage_instead_of_status_only():
    text = ("Sample original passage. " * 600) + "http://localhost:3100/admin/setup"
    passage = {
        "documentId": "version-2",
        "chunkId": "chunk-1",
        "text": text,
        "contextualText": text,
        "metadata": {"document_title": "Setup", "sourceAnchor": ["layout" * 1000] * 25},
        "citation_link": "#knowledge-source=version-2%3Achunk-1",
    }
    result = compact_tool_result({
        "retrieval_mode": "unified",
        "retrieval_status": "completed",
        "total": 1,
        "items": [passage],
        "evidence_bundle": {"sources": [passage]},
    })
    assert len(json.dumps(result, ensure_ascii=False).encode()) < 64 * 1024
    assert result["evidence_available"]
    assert result["items"][0]["text"] == text
    assert result["items"][0]["citation_link"] == passage["citation_link"]


def test_128_kib_budget_preserves_combined_evidence_across_channels():
    items = [
        {
            "documentId": "version-2",
            "chunkId": f"chunk-{index}",
            "text": "\u6587" * 5000,
            "matchedBy": [channel],
        }
        for index, channel in enumerate(("original", "wiki", "graph", "original", "wiki", "graph", "original"))
    ]
    payload = {"retrieval_mode": "unified", "items": items}
    expanded = compact_tool_result(payload)
    previous = compact_tool_result(payload, max_bytes=64 * 1024)
    assert len(previous["items"]) == 4
    assert len(expanded["items"]) == len(items)
    assert {item["matchedBy"][0] for item in expanded["items"]} == {"original", "wiki", "graph"}
    assert len(json.dumps(expanded, ensure_ascii=False).encode()) < 128 * 1024
