"""Extraction keeps complete coverage and rejects unsupported graph claims."""

from app.services import graph_extraction


def test_graph_extracts_each_segment_and_validates_relation_quotes(monkeypatch):
    seen = []

    def model(_tenant, _model, system, user):
        seen.append(user)
        chunk_id = "c1" if "[c1]" in user else "c2"
        if chunk_id == "c1":
            return {"entities": [
                {"name": "Expense form", "kind": "concept", "chunkIds": ["c1"], "semanticType": "concept", "admission": {"basis": "defined_subject", "quote": "Expense form", "chunkIds": ["c1"]}},
                {"name": "Invoice", "kind": "concept", "chunkIds": ["c1"], "semanticType": "concept", "admission": {"basis": "defined_subject", "quote": "Invoice", "chunkIds": ["c1"]}},
                {"name": "Absent", "kind": "entity", "chunkIds": ["c1"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "Absent", "chunkIds": ["c1"]}},
            ], "relations": [
                {"source": "Expense form", "target": "Invoice", "type": "REQUIRES",
                 "quote": "Expense form requires an Invoice", "chunkIds": ["c1"], 'stateEvidence': {'mode': 'actual', 'quote': 'Expense form requires an Invoice', 'chunkIds': ['c1']}},
                {"source": "Invoice", "target": "Expense form", "type": "USES",
                 "quote": "Unsupported quote", "chunkIds": ["c1"], 'stateEvidence': {'mode': 'actual', 'quote': 'Unsupported quote', 'chunkIds': ['c1']}},
            ]}
        return {"entities": [{"name": "Travel policy", "kind": "entity", "chunkIds": ["c2"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "Travel policy", "chunkIds": ["c2"]}}], "relations": []}

    monkeypatch.setattr(graph_extraction, "call_json", model)
    chunks = [
        {"chunk_id": "c1", "text": "Expense form requires an Invoice. " * 150},
        {"chunk_id": "c2", "text": "Travel policy applies to employees. " * 150},
    ]
    entities, relations = graph_extraction.extract_graph("tenant", "model", chunks)
    assert len(seen) == 3
    assert {entity["name"] for entity in entities} == {"Expense form", "Invoice", "Travel policy"}
    assert len(relations) == 1
    assert relations[0]["type"] == "REQUIRES" and relations[0]["chunkIds"] == ["c1"]


def test_graph_rejects_relation_without_allowed_type(monkeypatch):
    monkeypatch.setattr(graph_extraction, "call_json", lambda *_args: {
        "entities": [
            {"name": "A", "kind": "entity", "chunkIds": ["c"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "A", "chunkIds": ["c"]}},
            {"name": "B", "kind": "entity", "chunkIds": ["c"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "B", "chunkIds": ["c"]}},
        ],
        "relations": [{"source": "A", "target": "B", "type": "USES", "quote": "A uses B", "chunkIds": ["c"], 'stateEvidence': {'mode': 'actual', 'quote': 'A uses B', 'chunkIds': ['c']}}],
    })
    entities, relations = graph_extraction.extract_graph(
        "tenant", "model", [{"chunk_id": "c", "text": "A uses B"}], relation_types=["REQUIRES"])
    assert len(entities) == 2 and relations == []


def test_graph_accepts_admin_defined_unicode_relation_and_rejects_other_types(monkeypatch):
    label = "\u5de5\u4f5c\u4e8e"
    seen = []

    def model(_tenant, _model, system, _user):
        seen.append(system)
        return {
            "entities": [
                {"name": "Alice", "kind": "entity", "chunkIds": ["c"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "Alice", "chunkIds": ["c"]}},
                {"name": "Finance", "kind": "entity", "chunkIds": ["c"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "Finance", "chunkIds": ["c"]}},
            ],
            "relations": [
                {"source": "Alice", "target": "Finance", "type": label,
                 "quote": "Alice works at Finance", "chunkIds": ["c"], 'stateEvidence': {'mode': 'actual', 'quote': 'Alice works at Finance', 'chunkIds': ['c']}},
                {"source": "Finance", "target": "Alice", "type": "USES",
                 "quote": "Alice works at Finance", "chunkIds": ["c"], 'stateEvidence': {'mode': 'actual', 'quote': 'Alice works at Finance', 'chunkIds': ['c']}},
            ],
        }

    monkeypatch.setattr(graph_extraction, "call_json", model)
    _, relations = graph_extraction.extract_graph(
        "tenant", "model", [{"chunk_id": "c", "text": "Alice works at Finance"}],
        relation_types=[label],
    )
    assert len(relations) == 1 and relations[0]["type"] == label
    assert label in seen[-1] and '"USES"' not in seen[-1]


def test_relationship_stage_receives_validated_consolidated_inventory(monkeypatch):
    calls = []

    def model(_tenant, _model, system, user):
        calls.append((system, user))
        if len(calls) == 1:
            return {"entities": [
                {"name": "Service Framework", "kind": "concept", "aliases": ["SF"], "chunkIds": ["c"], "semanticType": "concept", "admission": {"basis": "defined_subject", "quote": "Service Framework", "chunkIds": ["c"]}},
                {"name": "SF", "kind": "concept", "chunkIds": ["c"], "semanticType": "concept", "admission": {"basis": "defined_subject", "quote": "SF", "chunkIds": ["c"]}},
                {"name": "Beacon Desk", "kind": "entity", "chunkIds": ["c"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "Beacon Desk", "chunkIds": ["c"]}},
                {"name": "Invented", "kind": "entity", "chunkIds": ["c"], "semanticType": "object", "admission": {"basis": "identified_object", "quote": "Invented", "chunkIds": ["c"]}},
            ]}
        assert '"name": "Invented"' not in user
        assert '"name": "SF"' not in user
        assert '"name": "Service Framework"' in user
        return {"relations": [
            {"source": "Beacon Desk", "target": "Service Framework", "type": "USES",
             "quote": "Beacon Desk uses Service Framework (SF)", "chunkIds": ["c"], 'stateEvidence': {'mode': 'actual', 'quote': 'Beacon Desk uses Service Framework (SF)', 'chunkIds': ['c']}},
            {"source": "Beacon Desk", "target": "Invented", "type": "USES",
             "quote": "Beacon Desk uses Service Framework (SF)", "chunkIds": ["c"], 'stateEvidence': {'mode': 'actual', 'quote': 'Beacon Desk uses Service Framework (SF)', 'chunkIds': ['c']}},
        ]}

    monkeypatch.setattr(graph_extraction, "call_json", model)
    entities, relations = graph_extraction.extract_graph(
        "tenant", "model", [{"chunk_id": "c", "text": "Beacon Desk uses Service Framework (SF)."}])
    assert len(calls) == 2
    assert {entity["name"] for entity in entities} == {"Service Framework", "Beacon Desk"}
    assert len(relations) == 1
    assert relations[0]["target"] == ("concept", "serviceframework")
