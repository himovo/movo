import ast
from pathlib import Path
import runpy

from app.services.graph_relation_catalog import DEFAULT_RELATION_TYPES, LEGACY_RELATION_TYPES, upgrade_graph_settings
from app.services.graph_relation_guidance import RELATION_GUIDANCE, build_relation_prompt


def test_catalogs_and_translated_ui_presets_match_across_services():
    root = Path(__file__).resolve().parents[3]
    admin = runpy.run_path(root / 'services/admin-api/app/services/graph_relation_catalog.py')
    text = (root / 'apps/admin-web/src/views/knowledge/graphRelationPresets.ts').read_text()
    frontend = ast.literal_eval(text.split('export const graphRelationPresets = ', 1)[1].rstrip(';\n'))
    assert list(DEFAULT_RELATION_TYPES) == frontend == list(admin['DEFAULT_RELATION_TYPES'])
    assert len(DEFAULT_RELATION_TYPES) == 27
    assert set(DEFAULT_RELATION_TYPES) == set(RELATION_GUIDANCE)
    locales = (root / 'apps/admin-web/src/locales/modules/wiki.ts').read_text()
    assert all(f"'graph.relation.{label}':" in locales for label in DEFAULT_RELATION_TYPES)


def test_only_legacy_full_defaults_are_automatically_expanded():
    old = {'enabled': False, 'modelInstanceId': 'model', 'relationTypes': list(reversed(LEGACY_RELATION_TYPES))}
    upgraded = upgrade_graph_settings(old)
    assert upgraded['relationTypes'] == list(DEFAULT_RELATION_TYPES)
    assert not upgraded['enabled'] and upgraded['modelInstanceId'] == 'model'
    assert len(old['relationTypes']) == 12
    for selected in (['USES'], ['Custom_Relation'], list(LEGACY_RELATION_TYPES)):
        version = 2 if len(selected) == 12 else 1
        result = upgrade_graph_settings({'relationTypes': selected, 'relationCatalogVersion': version})
        assert result['relationTypes'] == selected


def test_prompts_only_define_enabled_types_and_preserve_role_scope():
    prompt = build_relation_prompt('Base rules', {'RESPONSIBLE_FOR', 'PARTICIPATES_IN'})
    assert 'RESPONSIBLE_FOR: Accountable person or team ->' in prompt
    assert 'PARTICIPATES_IN: Participant person or organization ->' in prompt
    assert 'CAUSES:' not in prompt
    assert 'does not imply being that supervisor' not in prompt
    assert 'role, scope, conditions, effective time and negation' in prompt
