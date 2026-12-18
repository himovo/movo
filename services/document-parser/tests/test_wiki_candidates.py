from app.services.wiki_candidates import eligible, merge_candidate


def _raw(quotes, *, role="secondary"):
    return {"name": "Topic", "aliases": [], "description": "A described topic.",
            "details": "A described topic with evidence.", "role": role,
            "evidenceQuotes": quotes}


def test_secondary_table_row_does_not_pass_candidate_gate() -> None:
    row = "| Topic | A workflow, a tool, and a metric |"
    candidates = {}
    segment = [{"id": "c1", "text": "| Name | Description |\n| --- | --- |\n" + row}]
    merge_candidate(candidates, _raw([
        {"chunkId": "c1", "quote": "A workflow"},
        {"chunkId": "c1", "quote": "a tool"},
    ]), "concept", segment)
    assert len(candidates) == 1
    assert not eligible(next(iter(candidates.values())), "standard", "Other document")


def test_separate_segments_can_support_one_topic() -> None:
    candidates = {}
    for chunk_id, sentence in (("c1", "Topic records a request."),
                               ("c2", "Topic validates the request.")):
        merge_candidate(candidates, _raw([{"chunkId": chunk_id, "quote": sentence}]),
                        "concept", [{"id": chunk_id, "text": sentence}])
    candidate = next(iter(candidates.values()))
    assert eligible(candidate, "standard", "Other document")
    assert candidate["chunkIds"] == {"c1", "c2"}


def test_unsupported_quote_does_not_create_candidate() -> None:
    candidates = {}
    merge_candidate(candidates, _raw([{"chunkId": "c1", "quote": "Invented fact."}], role="primary"),
                    "entity", [{"id": "c1", "text": "Topic has a documented fact."}])
    assert not candidates


def test_invalid_quote_does_not_erase_valid_evidence() -> None:
    candidates = {}
    merge_candidate(candidates, _raw([
        {"chunkId": "c1", "quote": "Topic has a documented fact."},
        {"chunkId": "c1", "quote": "Invented fact."},
    ], role="primary"), "entity", [{"id": "c1", "text": "Topic has a documented fact."}])
    candidate = next(iter(candidates.values()))
    assert candidate["evidenceChunkIds"] == {"c1"}
    assert eligible(candidate, "standard", "Topic report")


def test_focused_requires_primary_or_supported_major() -> None:
    candidates = {}
    text = "Topic records a request. Topic validates the request."
    quotes = [{"chunkId": "c1", "quote": sentence}
              for sentence in ("Topic records a request.", "Topic validates the request.")]
    merge_candidate(candidates, _raw(quotes), "concept", [{"id": "c1", "text": text}])
    candidate = next(iter(candidates.values()))
    assert not eligible(candidate, "focused", "Other document")
    candidate["roles"].add("major")
    assert eligible(candidate, "focused", "Other document")
