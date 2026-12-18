from app.enterprise_capabilities.knowledge.derived_support import supported_wiki_pages, supported_graph_relations


def test_missing_original_does_not_expose_unsupported_summary():
    page = {'id': 'summary', 'body': 'Two modules', 'description': 'Two modules',
            'sourcesComplete': True, 'sourceRefs': ['d:a', 'd:b']}
    result = supported_wiki_pages([page], [{'citation_ref': 'd:a'}])[0]
    assert result['body'] == result['description'] == ''
    assert result['sourceRefs'] == ['d:a']
    assert result['contextStatus'] == 'read_originals_required'


def test_complete_unclipped_originals_allow_summary():
    page = {'body': 'Two modules', 'sourcesComplete': True, 'sourceRefs': ['d:a', 'd:b']}
    result = supported_wiki_pages([page], [{'citation_ref': 'd:a'}, {'citation_ref': 'd:b'}])[0]
    assert result['body'] == 'Two modules'
    assert result['contextStatus'] == 'supported'


def test_clipped_or_unresolved_originals_are_not_full_support():
    page = {'body': 'Two modules', 'sourcesComplete': True, 'sourceRefs': ['d:a', 'd:b']}
    result = supported_wiki_pages([page], [{'citation_ref': 'd:a'}, {'citation_ref': 'd:b', 'excerptTruncated': True}])[0]
    assert result['body'] == ''
    page['sourcesComplete'] = False
    result = supported_wiki_pages([page], [{'citation_ref': 'd:a'}, {'citation_ref': 'd:b'}])[0]
    assert result['body'] == ''


def test_relation_requires_its_exact_quote_in_retained_original():
    relation = {'documentId': 'd', 'chunkId': 'a', 'quote': 'Uses the engine'}
    assert supported_graph_relations([relation], [{'citation_ref': 'd:a', 'text': 'Uses the engine safely'}]) == [{**relation, 'qualifiers': []}]
    assert supported_graph_relations([relation], [{'citation_ref': 'd:a', 'text': 'Clipped context'}]) == []


def test_qualifier_requires_its_original_quote_to_survive_fusion():
    qualifier = {'label': 'Role', 'value': 'Technical lead', 'quote': 'Rae leads Cedar', 'sourceRefs': ['d:b']}
    relation = {'documentId': 'd', 'chunkId': 'a', 'quote': 'Rae is responsible', 'qualifiers': [qualifier]}
    primary = {'citation_ref': 'd:a', 'text': 'Rae is responsible'}
    assert supported_graph_relations([relation], [primary])[0]['qualifiers'] == []
    supported = supported_graph_relations([relation], [primary, {'citation_ref': 'd:b', 'text': 'Rae leads Cedar'}])
    assert supported[0]['qualifiers'] == [qualifier]


def test_fact_state_evidence_must_survive_fusion_before_relation_is_used():
    relation = {'documentId': 'd', 'chunkId': 'a', 'quote': 'The initiative creates a service',
                'assertion': 'planned', 'stateEvidence': {'mode': 'intended',
                    'quote': 'Implementation has not started', 'sourceRefs': ['d:b']}}
    primary = {'citation_ref': 'd:a', 'text': 'The initiative creates a service'}
    assert supported_graph_relations([relation], [primary]) == []
    assert supported_graph_relations([relation], [primary, {'citation_ref': 'd:b', 'text': 'Clipped'}]) == []
    assert supported_graph_relations([relation], [primary, {
        'citation_ref': 'd:b', 'text': 'Implementation has not started'}])[0]['assertion'] == 'planned'
