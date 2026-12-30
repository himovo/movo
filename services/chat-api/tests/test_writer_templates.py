from app.enterprise_capabilities.content.writer_engine.unified_compose.prompt_registry import PromptRegistry


def test_writer_templates_render():
    registry = PromptRegistry()
    for name in (
        "single_pass translator visual_prompt_builder visual_decider visual_injector "
        "section_calibrator section_summarizer outline_planner outline_planner_agreement "
        "section_writer section_writer_agreement outline_prompt_normalizer section_prompt_normalizer"
    ).split():
        assert registry.get(name, language_name="English", source_language="en", target_language="fr",
                            heading="1", display_title="Test", target_words="120")
