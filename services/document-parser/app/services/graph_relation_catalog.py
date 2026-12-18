"""Versioned enterprise relationship vocabulary and legacy-default compatibility."""

CATALOG_VERSION = 2
LEGACY_RELATION_TYPES = (
    'IS_A',
    'PART_OF',
    'REQUIRES',
    'USES',
    'APPLIES_TO',
    'PROVIDES',
    'MANAGED_BY',
    'CREATED_BY',
    'LOCATED_IN',
    'PRECEDES',
    'CONFLICTS_WITH',
    'EQUIVALENT_TO',
)
DEFAULT_RELATION_TYPES = (*LEGACY_RELATION_TYPES,
    'RESPONSIBLE_FOR',
    'PARTICIPATES_IN',
    'EXECUTED_BY',
    'REQUIRES_APPROVAL_BY',
    'MAINTAINED_BY',
    'SUPERSEDES',
    'OWNED_BY',
    'INTEGRATES_WITH',
    'PROHIBITS',
    'CAUSES',
    'MITIGATES',
    'ADDRESSES',
    'COLLABORATES_WITH',
    'COLLEAGUE_OF',
    'SIMILAR_TO',
)


SYMMETRIC_RELATION_TYPES = frozenset({'CONFLICTS_WITH', 'EQUIVALENT_TO', 'COLLABORATES_WITH', 'COLLEAGUE_OF', 'SIMILAR_TO'})

def upgrade_graph_settings(values: dict) -> dict:
    graph = dict(values)
    selected = graph.get('relationTypes')
    if selected is None or (int(graph.get('relationCatalogVersion') or 1) < CATALOG_VERSION
                            and set(selected) == set(LEGACY_RELATION_TYPES)):
        graph['relationTypes'] = list(DEFAULT_RELATION_TYPES)
    graph['relationCatalogVersion'] = CATALOG_VERSION
    return graph
