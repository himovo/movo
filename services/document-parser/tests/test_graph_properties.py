from pathlib import Path
import runpy

from app.services.graph_properties import add_property, normalize_properties, property_text


def test_fullwidth_punctuation_and_spacing_merge_across_extraction_channels():
    attributes = {}
    add_property(attributes, 'Phase\uff1a  underway', 'Exact source', ['a'])
    add_property(attributes, 'phase : underway', 'Exact source', ['b'])
    assert attributes == {('Phase: underway', 'Exact source'): {'a', 'b'}}


def test_different_values_case_sensitive_identifiers_and_evidence_remain_distinct():
    attributes = {}
    for text, quote in [('Code: ABC', 'Source A'), ('Code: abc', 'Source A'), ('Code: ABC', 'Source B')]:
        add_property(attributes, text, quote, ['c'])
    assert len(attributes) == 3
    assert property_text('https://example.com/path') == 'https://example.com/path'
    assert property_text('Endpoint: https://example.com/path') == 'Endpoint: https://example.com/path'


def test_merged_alias_properties_are_normalized_before_publication():
    entities = {'node': {'attributes': {('Duration\uff1a 5 days', 'Quote'): {'a'}, ('Duration: 5 days', 'Quote'): {'b'}}}}
    normalize_properties(entities)
    assert entities['node']['attributes'] == {('Duration: 5 days', 'Quote'): {'a', 'b'}}


def test_admin_read_normalization_matches_worker_write_normalization():
    root = Path(__file__).resolve().parents[3]
    admin = runpy.run_path(root / 'services/admin-api/app/services/graph_properties.py')['property_text']
    for value in ['Phase\uff1a underway', 'Phase :  underway', 'Code: ABC', 'https://example.com']:
        assert admin(value) == property_text(value)
