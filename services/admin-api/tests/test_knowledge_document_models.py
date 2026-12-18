import pytest
from pydantic import ValidationError

from app.api.knowledge_document_models import DocumentUpdatePayload


def test_document_name_rejects_whitespace_and_normalizes_valid_name():
    with pytest.raises(ValidationError):
        DocumentUpdatePayload(name=' \t\n ')
    assert DocumentUpdatePayload(name='  Document  ').name == 'Document'
