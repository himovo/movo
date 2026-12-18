from app.dsh_runtime.evidence_projection import project_execution_evidence
from app.enterprise_capabilities.evidence.foundation import normalize_evidence_bundle
from app.enterprise_capabilities.knowledge.unified_search import evidence_bundle


def bundle(count=2):
    return evidence_bundle('query', [{
        'documentId': 'doc', 'chunkId': f'c{i}', 'generationId': 'v2', 'chunkStage': 'raw',
        'citation_ref': f'doc:c{i}', 'text': 'Source text',
        'metadata': {'document_title': 'Guide'}, 'matchedBy': ['original', 'wiki', 'graph'],
    } for i in range(count)], 'en')


def test_channels_and_citations_survive_runtime_normalization():
    payload = project_execution_evidence(normalize_evidence_bundle(bundle()), answer='Supported [1](#knowledge-source=doc%3Ac0).')
    assert payload['sources'][0]['retrieval_channels'] == ['original', 'wiki', 'graph']
    assert payload['sources'][0]['citation_status'] == 'cited'
    assert payload['sources'][1]['citation_status'] == 'candidate'
    assert payload['sources'][0]['source_anchor']['generationId'] == 'v2'


def test_bare_ids_and_code_examples_do_not_prove_citation():
    answer = 'doc:c0 `Example [1](#knowledge-source=doc%3Ac0)`\n```md\n[2](#knowledge-source=doc%3Ac1)\n```'
    payload = project_execution_evidence(bundle(), answer=answer)
    assert all(source['citation_status'] == 'candidate' for source in payload['sources'])


def test_sources_beyond_twelve_are_preserved_and_can_be_cited():
    payload = project_execution_evidence(normalize_evidence_bundle(bundle(30)), answer='Claim [30](#knowledge-source=doc%3Ac29).')
    assert len(payload['sources']) == 30
    assert next(source for source in payload['sources'] if source['chunk_id'] == 'c29')['citation_status'] == 'cited'


def test_late_original_read_citation_survives_many_duplicate_candidates():
    evidence = bundle(40)
    results = evidence['results']
    evidence['results'] = [*results, *results, {**results[0], 'meta': {
        **results[0]['meta'], 'document_id': 'read-doc', 'chunk_id': 'late',
        'citation_id': 'read-doc:late', 'retrieval_channels': ['original'],
    }}]
    payload = project_execution_evidence(evidence, answer='Verified [1](#knowledge-source=read-doc%3Alate).')
    assert len(payload['sources']) == 41
    assert payload['sources'][0]['document_id'] == 'read-doc'
    assert payload['sources'][0]['citation_status'] == 'cited'


def test_search_and_original_read_of_same_passage_keep_both_reference_forms():
    evidence = bundle(1)
    original = evidence['results'][0]
    evidence['results'] = [
        {**original, 'meta': {**original['meta'], 'citation_id': 'e:compact'}},
        {**original, 'tool': 'knowledge_read_document'},
    ]
    for reference in ('e%3Acompact', 'doc%3Ac0'):
        payload = project_execution_evidence(evidence, answer=f'Verified [1](#knowledge-source={reference}).')
        assert len(payload['sources']) == 1
        assert payload['sources'][0]['document_id'] == 'doc'
        assert payload['sources'][0]['citation_status'] == 'cited'
