"""Serializable provider errors and generation retry policy."""

from urllib.error import HTTPError


class ModelRequestError(RuntimeError):
    def __init__(self, status_code: int):
        self.status_code = status_code
        super().__init__(status_code)

    def __str__(self) -> str:
        if self.status_code == 402:
            return 'Model provider rejected the request: HTTP 402 (payment required or insufficient balance)'
        return f'Model provider rejected the request: HTTP {self.status_code}'


def retryable_generation_error(error: Exception) -> bool:
    status = error.status_code if isinstance(error, ModelRequestError) else error.code if isinstance(error, HTTPError) else None
    return status is None or status in {408, 409, 425, 429} or status >= 500
