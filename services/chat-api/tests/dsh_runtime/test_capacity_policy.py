import pytest

from app.context_engine.model_capacity import resolve_capacity
from app.dsh_runtime.events.failure_details import terminal_failure


def test_capacity_resolution():
    assert resolve_capacity("gpt-4o", 64000).tokens == 64000
    assert resolve_capacity("GPT-4o", 0).tokens == 128000
    assert resolve_capacity("private-model", 32768).tokens == 32768
    for configured in (None, 0):
        fallback = resolve_capacity("private-model", configured)
        assert fallback.tokens == 256_000
        assert fallback.source == "compatibility"
    with pytest.raises(ValueError, match="MODEL_CONTEXT_INVALID"):
        resolve_capacity("private-model", 8192, 8192)


def test_nested_failure_redacts_provider_details():
    error = dict(code="MODEL_SWITCH_COMPACTION_FAILED", message="private")
    result = terminal_failure(dict(kind="error", error=error))
    assert result["code"] == error["code"] and "private" not in str(result)
    assert terminal_failure(dict(kind="error", error={"message": "private"})) == {}
