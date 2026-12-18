from app.services.vector_errors import batch_error_message


def test_failed_batch_does_not_copy_source_text_or_vectors_into_error():
    row = {'properties': {'text': 'PRIVATE_SOURCE_PARAGRAPH'}, 'vector': [0.123456789],
           'result': {'errors': {'error': [{'message': 'store is read-only'}]}}}
    message = batch_error_message([row] * 50)
    assert message == 'Weaviate batch upsert failed for 50 object(s): store is read-only'
    assert 'PRIVATE_SOURCE_PARAGRAPH' not in message and '0.123456789' not in message


def test_provider_errors_are_bounded_and_unique():
    message = batch_error_message([{'result': {'errors': {'error': [{'message': 'a' * 5000}]}}}] * 100)
    assert len(message) < 600
