import pytest

from app.services.graph_admission import admit_node, attach_properties, validated_qualifiers
from app.services import graph_extraction


def node(name, basis, quote, semantic='object', kind='entity'):
    return {'name': name, 'kind': kind, 'semanticType': semantic, 'chunkIds': ['c'], 'description': quote,
            'admission': {'basis': basis, 'quote': quote, 'chunkIds': ['c']}}


@pytest.mark.parametrize('name,basis,quote,semantic,kind', [
    ('Rae', 'identified_object', 'Rae leads Cedar.', 'object', 'entity'),
    ('Protected record', 'defined_subject', 'Protected record means a customer identifier.', 'concept', 'concept'),
    ('Verify eligibility', 'operational_object', 'Verify eligibility consumes an employee record before approval.', 'activity', 'concept'),
])
def test_independent_objects_concepts_and_activities_need_no_frequency_threshold(name, basis, quote, semantic, kind):
    admitted, reason = admit_node(node(name, basis, quote, semantic, kind), {'c': quote})
    assert admitted and not reason
    assert admitted['semanticType'] == semantic


def test_missing_or_unbacked_admission_is_rejected_without_word_blacklists():
    assert admit_node({'name': 'Any word', 'kind': 'concept'}, {'c': 'Any word'})[1] == 'missing_admission'
    raw = node('Custom topic', 'defined_subject', 'Invented definition', 'concept', 'concept')
    assert admit_node(raw, {'c': 'Custom topic is mentioned.'})[1] == 'unbacked_admission'


def test_properties_keep_original_evidence_without_creating_extra_nodes():
    entries = {('entity', 'device'): {'name': 'Device', 'chunkIds': {'c'}, 'attributes': {}}}
    text = 'Device has a retention period of 14 days.'
    count = attach_properties([{'owner': 'Device', 'label': 'Retention', 'value': '14 days', 'quote': text, 'chunkIds': ['c']}], entries, {'c': text})
    assert count == 1 and len(entries) == 1
    assert entries[('entity', 'device')]['attributes'][('Retention: 14 days', text)] == {'c'}


def test_same_phrase_can_be_a_property_or_an_independent_process_from_different_context():
    quote = 'Client updates is a controlled process with intake, review and a named owner.'
    admitted, _ = admit_node(node('Client updates', 'operational_object', quote, 'activity', 'concept'), {'c': quote})
    assert admitted
    entries = {('entity', 'rae'): {'name': 'Rae', 'chunkIds': {'c'}, 'attributes': {}}}
    duty = 'Rae handles client updates.'
    assert attach_properties([{'owner': 'Rae', 'label': 'Duty', 'value': 'client updates', 'quote': duty, 'chunkIds': ['c']}], entries, {'c': duty}) == 1


def test_unbacked_qualifiers_are_not_accepted():
    assert validated_qualifiers([{'label': 'Role', 'value': 'Owner', 'quote': 'Invented', 'chunkIds': ['c']}], {'c': 'Actual statement'}) == []


def test_assignment_scope_survives_extraction_without_duty_nodes(monkeypatch):
    quote = 'Rae leads Cedar technically and handles scheduling.'
    def model(_tenant, _model, _system, user):
        if '<entity_inventory>' not in user:
            return {'entities': [node('Rae', 'identified_object', quote), node('Cedar', 'identified_object', quote),
                                 {'name': 'scheduling', 'kind': 'concept', 'chunkIds': ['c']}]}
        assert '"name": "scheduling"' not in user
        return {'relations': [{'source': 'Rae', 'target': 'Cedar', 'type': 'RESPONSIBLE_FOR', 'quote': quote,
                               'chunkIds': ['c'], 'assertion': 'established', 'description': quote,
                               'qualifiers': [{'label': 'Role', 'value': 'Technical lead', 'quote': quote, 'chunkIds': ['c']},
                                              {'label': 'Duty', 'value': 'scheduling', 'quote': quote, 'chunkIds': ['c']}], 'stateEvidence': {'mode': 'actual', 'quote': quote, 'chunkIds': ['c']}}]}
    monkeypatch.setattr(graph_extraction, 'call_json', model)
    entities, relations = graph_extraction.extract_graph('tenant', 'model', [{'chunk_id': 'c', 'text': quote}])
    assert len(entities) == 2 and len(relations) == 1
    assert len(relations[0]['qualifiers']) == 2
    assert all(not entry['attributes'] for entry in entities)


@pytest.mark.parametrize('assertion', ['negated', 'hypothetical'])
def test_nonfacts_do_not_become_positive_edges(monkeypatch, assertion):
    quote = 'A and B appear in a hypothetical scenario.'
    def model(_tenant, _model, _system, user):
        if '<entity_inventory>' not in user:
            return {'entities': [node(name, 'identified_object', quote) for name in ('A', 'B')]}
        return {'relations': [{'source': 'A', 'target': 'B', 'type': 'USES', 'quote': quote,
                               'chunkIds': ['c'], 'assertion': assertion, 'stateEvidence': {'mode': assertion, 'quote': quote, 'chunkIds': ['c']}}]}
    monkeypatch.setattr(graph_extraction, 'call_json', model)
    _, relations = graph_extraction.extract_graph('tenant', 'model', [{'chunk_id': 'c', 'text': quote}])
    assert relations == []


def test_static_fields_cannot_be_used_as_workflow_order_endpoints(monkeypatch, caplog):
    quote = 'Scope and effort are fields in a planning record.'
    def model(_tenant, _model, _system, user):
        if '<entity_inventory>' not in user:
            return {'entities': [node(name, 'defined_subject', quote, 'concept', 'concept') for name in ('Scope', 'effort')]}
        return {'relations': [{'source': 'Scope', 'target': 'effort', 'type': 'PRECEDES',
                               'quote': quote, 'chunkIds': ['c'], 'assertion': 'normative', 'stateEvidence': {'mode': 'required', 'quote': quote, 'chunkIds': ['c']}}]}
    monkeypatch.setattr(graph_extraction, 'call_json', model)
    with caplog.at_level('INFO'):
        _, relations = graph_extraction.extract_graph('tenant', 'model', [{'chunk_id': 'c', 'text': quote}])
    assert relations == [] and 'incompatible_endpoint_semantics' in caplog.text


def test_complete_admission_failure_cannot_silently_replace_existing_graph(monkeypatch):
    monkeypatch.setattr(graph_extraction, 'call_json', lambda *_args: {'entities': [{'name': 'Object', 'kind': 'entity', 'chunkIds': ['c']}]})
    with pytest.raises(ValueError, match='existing graph must be retained'):
        graph_extraction.extract_graph('tenant', 'model', [{'chunk_id': 'c', 'text': 'Object exists.'}])
