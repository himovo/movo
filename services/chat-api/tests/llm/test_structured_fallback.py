import pytest
from pydantic import BaseModel

from app.llm.structured_fallback import extract_json_text, validate_structured_text


class _Item(BaseModel):
    a: int


def test_extracts_plain_object() -> None:
    assert extract_json_text('{"a": 1}') == '{"a": 1}'


def test_extracts_object_from_prose() -> None:
    assert extract_json_text('Here you go: {"a": 1} hope it helps') == '{"a": 1}'


def test_extracts_object_from_markdown_fence() -> None:
    assert extract_json_text('```json\n{"a": 1}\n```') == '{"a": 1}'


def test_extracts_array() -> None:
    assert extract_json_text('result: [1, 2, 3]') == '[1, 2, 3]'


def test_ignores_brace_inside_prose_quotes() -> None:
    raw = 'He said "use {" but then {"a":1}'
    assert extract_json_text(raw) == '{"a":1}'


def test_ignores_bracket_inside_prose_quotes() -> None:
    raw = 'The pattern "[x]" is common, but the answer is {"a": 2}'
    assert extract_json_text(raw) == '{"a": 2}'


def test_autocloses_truncated_object() -> None:
    assert extract_json_text('{"a": 1') == '{"a": 1}'


def test_returns_cleaned_text_without_brackets() -> None:
    assert extract_json_text('no json here') == 'no json here'


def test_empty_input_returns_empty_object() -> None:
    assert extract_json_text('') == '{}'
    assert extract_json_text(None) == '{}'


def test_validate_structured_text_after_prose_quotes() -> None:
    raw = 'He said "use {" but then {"a":1}'
    assert validate_structured_text(raw, _Item) == _Item(a=1)


def test_validate_structured_text_rejects_non_schema_json() -> None:
    with pytest.raises(ValueError):
        validate_structured_text('He said "use {" but then {"b":1}', _Item)


def test_pathological_many_brace_starts_stays_fast() -> None:
    import time

    raw = 'He said "use {" ' * 8000 + '{"a":1}'
    started = time.monotonic()
    assert extract_json_text(raw) == '{"a":1}'
    assert time.monotonic() - started < 2.0


def test_noisy_prefix_preserves_nested_answer() -> None:
    raw = 'He said "use {" ' * 8000 + '{"a":2,"example":{"a":1}}'
    assert validate_structured_text(raw, _Item).a == 2


def test_invalid_envelope_does_not_promote_nested_example() -> None:
    raw = '{"bad": , "example":{"a":1}} answer {"a":2}'
    assert validate_structured_text(raw, _Item).a == 2


def test_invalid_envelope_without_answer_requires_repair() -> None:
    with pytest.raises(ValueError):
        validate_structured_text('{"bad": , "example":{"a":1}}', _Item)


def test_skip_schema_mismatch_without_selecting_nested_values() -> None:
    assert validate_structured_text('Example [{"a":1}] answer {"a":2}', _Item).a == 2


def test_preserve_first_matching_object() -> None:
    assert validate_structured_text('{"a":1} {"a":2}', _Item).a == 1


def test_many_invalid_candidates_before_nested_array() -> None:
    assert extract_json_text('[x] ' * 200 + '[{"a":2}]') == '[{"a":2}]'


def test_escaped_quotes_and_braces_in_string() -> None:
    answer = r'{"text":"say \"[hi]}\"","a":2}'
    assert extract_json_text('prefix ' + answer + ' suffix') == answer


def test_keeps_first_invalid_span_for_diagnostics() -> None:
    assert extract_json_text("prefix [x] trailing") == "[x]"
