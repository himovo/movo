import pytest

from app.services.graph_assertions import resolve_assertion


@pytest.mark.parametrize('mode,expected', [
    ('actual', 'established'), ('ongoing', 'ongoing'), ('intended', 'planned'),
    ('required', 'normative'), ('conditional', 'conditional'),
])
def test_assertion_is_derived_from_cited_modality_and_overrides_conflicting_label(mode, expected):
    quote = 'An independently cited statement.'
    state, error = resolve_assertion({'assertion': 'established', 'stateEvidence': {
        'mode': mode, 'quote': quote, 'chunkIds': ['c'],
    }}, {'c': quote})
    assert not error and state['assertion'] == expected
    assert state['stateEvidence']['chunkIds'] == ['c']


def test_missing_or_fabricated_state_cannot_default_to_established():
    assert resolve_assertion({'assertion': 'established'}, {'c': 'Source'}) == (None, 'missing_state_evidence')
    raw = {'stateEvidence': {'mode': 'actual', 'quote': 'Invented completion', 'chunkIds': ['c']}}
    assert resolve_assertion(raw, {'c': 'A statement of intent'}) == (None, 'unbacked_state_evidence')


@pytest.mark.parametrize('mode', ['negated', 'hypothetical', 'uncertain'])
def test_nonfactual_modalities_are_not_published_as_positive_edges(mode):
    assert resolve_assertion({'stateEvidence': {'mode': mode, 'quote': 'Source', 'chunkIds': ['c']}}, {'c': 'Source'}) == (None, 'unsupported_state')
