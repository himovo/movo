"""Alias consolidation retains ambiguous identities and unions provenance."""

from app.services.graph_identity import consolidate_aliases
from app.services.graph_extraction import key


def entry(name, aliases=(), kind='concept', chunk='c'):
    return {'name': name, 'kind': kind, 'aliases': list(aliases),
            'chunkIds': {chunk}, 'attributes': {}, 'description': name}


def test_aliases_merge_evidence_and_keep_distinct_kinds():
    entities = {('concept', 'framework'): entry('Framework', ['FW']),
                ('concept', 'fw'): entry('FW', chunk='d'),
                ('entity', 'fw'): entry('FW', kind='entity')}
    merged, _ = consolidate_aliases(entities, [], key)
    assert set(merged) == {('concept', 'framework'), ('entity', 'fw')}
    assert merged[('concept', 'framework')]['chunkIds'] == {'c', 'd'}


def test_ambiguous_alias_is_not_assigned_to_either_owner():
    entities = {('concept', 'first'): entry('First', ['FW']),
                ('concept', 'second'): entry('Second', ['FW']),
                ('concept', 'fw'): entry('FW')}
    merged, _ = consolidate_aliases(entities, [], key)
    assert len(merged) == 3
