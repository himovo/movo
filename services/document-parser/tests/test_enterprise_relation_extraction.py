import pytest

from app.services import graph_extraction


EXAMPLES = [
    ('RESPONSIBLE_FOR', 'Rae', 'Orion', 'Rae is the technical lead of Orion.'),
    ('PARTICIPATES_IN', 'Security', 'Orion', 'Security participates in Orion.'),
    ('EXECUTED_BY', 'Invoice verification', 'Finance', 'Invoice verification is performed by Finance.'),
    ('REQUIRES_APPROVAL_BY', 'Travel requests', 'Supervisor', 'Travel requests require approval by Supervisor.'),
    ('MAINTAINED_BY', 'Portal', 'Operations', 'Portal is maintained by Operations.'),
    ('SUPERSEDES', 'Policy 2026', 'Policy 2024', 'Policy 2026 formally replaces Policy 2024.'),
    ('OWNED_BY', 'Patent', 'Aster', 'Patent is owned by Aster.'),
    ('INTEGRATES_WITH', 'Procurement', 'ERP', 'Procurement integrates with ERP.'),
    ('PROHIBITS', 'Security policy', 'Customer data export', 'Security policy prohibits Customer data export.'),
    ('CAUSES', 'Expired certificate', 'Authentication failure', 'Expired certificate causes Authentication failure.'),
    ('MITIGATES', 'Rate limiting', 'Overload', 'Rate limiting mitigates Overload.'),
    ('ADDRESSES', 'Password reset', 'Login problems', 'Password reset addresses Login problems.'),
    ('COLLABORATES_WITH', 'Aster', 'Beacon', 'Aster collaborates with Beacon.'),
    ('COLLEAGUE_OF', 'Rae', 'Morgan', 'Rae and Morgan are explicitly identified as colleagues.'),
    ('SIMILAR_TO', 'Product A', 'Product B', 'Product A is similar to Product B in deployment architecture.'),
]


@pytest.mark.parametrize('relation_type,source,target,quote', EXAMPLES)
def test_new_relationships_survive_inventory_and_original_quote_validation(monkeypatch, relation_type, source, target, quote):
    def model(_tenant, _model, system, user):
        if '<entity_inventory>' not in user:
            return {'entities': [{'name': name, 'kind': 'entity', 'chunkIds': ['c'], 'semanticType': 'object', 'admission': {'basis': 'identified_object', 'quote': name, 'chunkIds': ['c']}} for name in (source, target)]}
        assert f'{relation_type}:' in system
        return {'relations': [{'source': source, 'target': target, 'type': relation_type,
                               'description': quote, 'quote': quote, 'chunkIds': ['c'], 'stateEvidence': {'mode': 'actual', 'quote': quote, 'chunkIds': ['c']}}]}
    monkeypatch.setattr(graph_extraction, 'call_json', model)
    _, relations = graph_extraction.extract_graph('tenant', 'model', [{'chunk_id': 'c', 'text': quote}])
    assert len(relations) == 1
    assert relations[0]['type'] == relation_type
    if relation_type in {'COLLEAGUE_OF', 'COLLABORATES_WITH', 'SIMILAR_TO'}:
        assert {relations[0]['source'][1], relations[0]['target'][1]} == {graph_extraction.key(source), graph_extraction.key(target)}
    else:
        assert relations[0]['source'][1] == graph_extraction.key(source)
        assert relations[0]['target'][1] == graph_extraction.key(target)


def test_disallowed_type_is_rejected_with_diagnostic_reason(monkeypatch, caplog):
    def model(_tenant, _model, _system, user):
        if '<entity_inventory>' not in user:
            return {'entities': [{'name': name, 'kind': 'entity', 'chunkIds': ['c'], 'semanticType': 'object', 'admission': {'basis': 'identified_object', 'quote': name, 'chunkIds': ['c']}} for name in ('Rae', 'Orion')]}
        return {'relations': [{'source': 'Rae', 'target': 'Orion', 'type': 'RESPONSIBLE_FOR',
                               'quote': 'Rae leads Orion.', 'chunkIds': ['c'], 'stateEvidence': {'mode': 'actual', 'quote': 'Rae leads Orion.', 'chunkIds': ['c']}}]}
    monkeypatch.setattr(graph_extraction, 'call_json', model)
    with caplog.at_level('INFO'):
        _, relations = graph_extraction.extract_graph('tenant', 'model', [{'chunk_id': 'c', 'text': 'Rae leads Orion.'}], relation_types=['USES'])
    assert not relations
    assert 'disallowed_type' in caplog.text and 'proposed=1 accepted=0' in caplog.text


def test_symmetric_collaboration_does_not_create_duplicate_inverse_edges(monkeypatch):
    def model(_tenant, _model, _system, user):
        if '<entity_inventory>' not in user:
            return {'entities': [{'name': name, 'kind': 'entity', 'chunkIds': ['c'], 'semanticType': 'object', 'admission': {'basis': 'identified_object', 'quote': name, 'chunkIds': ['c']}} for name in ('Aster', 'Beacon')]}
        return {'relations': [{'source': source, 'target': target, 'type': 'COLLABORATES_WITH',
                               'quote': 'Aster collaborates with Beacon.', 'chunkIds': ['c'], 'stateEvidence': {'mode': 'actual', 'quote': 'Aster collaborates with Beacon.', 'chunkIds': ['c']}}
                              for source, target in [('Aster', 'Beacon'), ('Beacon', 'Aster')]]}
    monkeypatch.setattr(graph_extraction, 'call_json', model)
    _, relations = graph_extraction.extract_graph('tenant', 'model', [{'chunk_id': 'c', 'text': 'Aster collaborates with Beacon.'}])
    assert len(relations) == 1
    assert relations[0]['source'] == ('entity', 'aster')
    assert relations[0]['target'] == ('entity', 'beacon')
