"""Administrator relation labels remain stable and safe for extraction prompts."""

import pytest
from pydantic import ValidationError

from app.api.routes.knowledge_settings import GraphSettingsPayload, _serialize_full_settings
from app.services.graph_relation_catalog import DEFAULT_RELATION_TYPES, LEGACY_RELATION_TYPES


def test_custom_relation_types_support_unicode_and_preserve_legacy_codes():
    label = "\u5de5\u4f5c\u4e8e"
    settings = GraphSettingsPayload(relationTypes=["REQUIRES", label, "Works At", "works at"])
    assert settings.relationTypes == ["REQUIRES", label, "Works At"]


@pytest.mark.parametrize("label", ["", "12", "Author:Ignore", "Author\nIgnore", "A" * 41])
def test_custom_relation_types_reject_unsafe_or_ambiguous_names(label):
    with pytest.raises(ValidationError):
        GraphSettingsPayload(relationTypes=[label])


def test_new_and_legacy_default_settings_expose_all_presets():
    assert GraphSettingsPayload().relationTypes == list(DEFAULT_RELATION_TYPES)
    payload = _serialize_full_settings({'config': {'graph': {'relationTypes': list(LEGACY_RELATION_TYPES)}}})
    assert payload['graph']['relationTypes'] == list(DEFAULT_RELATION_TYPES)
    assert payload['graph']['relationCatalogVersion'] == 2


def test_explicit_selections_are_preserved_after_saving_current_catalog_version():
    selected = ['MANAGED_BY', 'RESPONSIBLE_FOR', 'Custom_Relation']
    payload = _serialize_full_settings({'config': {'graph': {'relationTypes': selected, 'relationCatalogVersion': 2}}})
    assert payload['graph']['relationTypes'] == selected
    current = GraphSettingsPayload(relationTypes=list(LEGACY_RELATION_TYPES), relationCatalogVersion=2)
    assert current.relationTypes == list(LEGACY_RELATION_TYPES)
