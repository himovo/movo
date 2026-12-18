import pickle

import pytest

from app.services.model_request_error import ModelRequestError, retryable_generation_error


def test_provider_payment_error_survives_celery_serialization():
    error = pickle.loads(pickle.dumps(ModelRequestError(402)))
    assert error.status_code == 402
    assert 'HTTP 402' in str(error)
    assert not retryable_generation_error(error)


@pytest.mark.parametrize('status', [400, 401, 402, 403, 404])
def test_permanent_provider_rejection_is_not_retried(status):
    assert not retryable_generation_error(ModelRequestError(status))


@pytest.mark.parametrize('status', [408, 429, 500, 502, 503])
def test_transient_provider_errors_are_retried(status):
    assert retryable_generation_error(ModelRequestError(status))


def test_unclassified_failures_keep_existing_retry_behavior():
    assert retryable_generation_error(RuntimeError('Temporary failure'))
