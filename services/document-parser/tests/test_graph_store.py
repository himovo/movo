"""Graph writes preserve document versions and source chunk evidence."""

from app.services.graph_store import prune_document, remove_document, replace_document


class FakeResult:
    def consume(self):
        return None


class FakeSession:
    def __init__(self, calls):
        self.calls = calls

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None

    def execute_write(self, operation):
        return operation(self)

    def run(self, query, **params):
        self.calls.append((query, params))
        return FakeResult()


class FakeDriver:
    def __init__(self):
        self.calls = []

    def session(self):
        return FakeSession(self.calls)


def test_replace_document_keeps_provenance_and_version_boundary():
    driver = FakeDriver()
    entities = [
        {"id": "a", "name": "Expense form", "kind": "concept", "nameKey": "expenseform", "aliasKeys": [],
         "description": "", "chunkIds": ["c1"], "attributes": [{"text": "Needs approval", "quote": "Expense form needs approval", "chunkIds": ["c1"]}]},
        {"id": "b", "name": "Invoice", "kind": "concept", "nameKey": "invoice", "aliasKeys": [],
         "description": "", "chunkIds": ["c2"], "attributes": []},
    ]
    relations = [{"source": ("concept", "expenseform"), "target": ("concept", "invoice"),
                  "type": "REQUIRES", "description": "", "quote": "Expense form requires Invoice", "chunkIds": ["c1"],
                  "assertion": "normative", "qualifiers": [{"label": "Condition", "value": "Travel", "quote": "Travel requires Invoice", "chunkIds": ["c2"]}], 'stateEvidence': {'mode': 'required', 'quote': 'Expense form requires Invoice', 'chunkIds': ['c1']}}]
    assert replace_document(driver, "tenant", "doc", "v2", entities, relations) == (2, 1)
    delete_calls = [(query, params) for query, params in driver.calls if "DETACH DELETE f" in query or "DETACH DELETE m" in query]
    assert len(delete_calls) == 2
    assert all(params["generation"] == "v2" for _, params in delete_calls)
    mention_rows = next(params["rows"] for query, params in driver.calls if "CREATE (m:KgMention" in query)
    assert mention_rows[0]["chunk"] == "c1" and mention_rows[0]["attributes"] == ["Needs approval"]
    assert mention_rows[0]["attributeQuotes"] == ["Expense form needs approval"]
    fact_rows = next(params["rows"] for query, params in driver.calls if "CREATE (f:KgFact" in query)
    assert fact_rows[0]["subjectId"] == "a" and fact_rows[0]["objectId"] == "b"
    assert fact_rows[0]["quote"] == "Expense form requires Invoice"
    assert fact_rows[0]['assertion'] == 'normative'
    assert 'Condition' in fact_rows[0]['qualifiers']
    import json
    assert json.loads(fact_rows[0]['stateEvidence']) == relations[0]['stateEvidence']
    prune_document(driver, "tenant", "doc", "v2")
    assert any(params.get("keep") == "v2" for _query, params in driver.calls)
    remove_document(driver, "tenant", "doc")
    assert any("generation:$generation" not in query and params.get("document") == "doc"
               for query, params in driver.calls if "DETACH DELETE f" in query)
