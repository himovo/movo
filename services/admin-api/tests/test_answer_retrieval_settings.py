"""Answer retrieval switches are opt-in and independent of generation."""
from app.api.routes.knowledge_settings import KnowledgeSettingsPayload, default_knowledge_settings


def test_old_config_does_not_enable_derived_answer_retrieval():
    settings = default_knowledge_settings()
    assert settings['retrieval']['wikiEnabled'] is False
    assert settings['retrieval']['graphEnabled'] is False


def test_retrieval_can_use_existing_data_without_generation():
    config = KnowledgeSettingsPayload.model_validate({
        'retrieval': {'wikiEnabled': True, 'graphEnabled': True},
        'wiki': {'enabled': False}, 'graph': {'enabled': False},
    })
    assert config.retrieval.wikiEnabled and config.retrieval.graphEnabled
    assert not config.wiki.enabled and not config.graph.enabled
