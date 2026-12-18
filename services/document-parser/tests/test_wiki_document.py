from app.services.wiki_document import ordered_segments, resolve_language
from app.services.wiki_prompts import GRANULARITY, candidate_prompt


def test_long_document_keeps_every_chunk_and_tail() -> None:
    chunks = [
        {"chunk_id": f"raw_{index:04d}", "text": f"Section {index}: " + ("evidence " * 1100)}
        for index in range(12)
    ]
    chunks[-1]["text"] += " OCR-derived final clause"
    segments = ordered_segments(chunks, max_chars=12000)
    joined = "\n".join(item["text"] for segment in segments for item in segment)
    assert len(segments) > 1
    assert "Section 0:" in joined
    assert "OCR-derived final clause" in joined
    assert {item["id"] for segment in segments for item in segment} == {chunk["chunk_id"] for chunk in chunks}


def test_overlap_removed_without_losing_new_text() -> None:
    shared = "Repeated overlap sentence. " * 4
    segments = ordered_segments([
        {"chunk_id": "one", "text": "First paragraph. " + shared},
        {"chunk_id": "two", "text": shared + "Second paragraph."},
    ])
    joined = " ".join(item["text"] for segment in segments for item in segment)
    assert joined.count("Repeated overlap sentence") == 4
    assert "Second paragraph." in joined


def test_granularity_modes_have_distinct_selection_rules() -> None:
    assert all(mode in GRANULARITY for mode in ("focused", "standard", "exhaustive"))
    assert "passing technology stacks" in candidate_prompt("document", "focused", "auto")
    assert "dedicated paragraph" in candidate_prompt("document", "standard", "auto")
    assert "even when briefly named" in candidate_prompt("document", "exhaustive", "auto")


def test_auto_language_uses_document_text() -> None:
    assert resolve_language([{"text": "\u62a5\u9500\u6d41\u7a0b\u548c\u53d1\u7968\u89c4\u5219" * 10 + " Agent Runtime"}], "auto") == "zh"
    assert resolve_language([{"text": "Expense policy and reimbursement rules apply to employees."}], "auto") == "en"
    assert resolve_language([{"text": "\u5831\u544a\u66f8\u306b\u8a18\u8f09\u3055\u308c\u305f\u904b\u7528\u624b\u9806\u3067\u3059\u3002" * 8}], "auto") == "ja"
    assert resolve_language([{"text": "Expense policy"}], "zh") == "zh"
