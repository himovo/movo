"""Normalize property presentation without merging different values or evidence."""

import re
import unicodedata


def property_text(text: str) -> str:
    normalized = re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', text)).strip()
    label, separator, value = normalized.partition(':')
    return f'{label.strip()}: {value.strip()}' if separator and not value.startswith('//') else normalized


def property_identity(text: str) -> str:
    normalized = property_text(text)
    label, separator, value = normalized.partition(':')
    return f'{label.casefold()}: {value}' if separator and not value.startswith('//') else normalized


def add_property(attributes: dict, text: str, quote: str, chunk_ids) -> None:
    text = property_text(text)
    if text and quote:
        existing = next((key for key in attributes if key[1] == quote and property_identity(key[0]) == property_identity(text)), (text, quote))
        attributes.setdefault(existing, set()).update(chunk_ids)


def normalize_properties(entities: dict) -> None:
    for entity in entities.values():
        merged = {}
        for (text, quote), chunks in entity['attributes'].items():
            add_property(merged, text, quote, chunks)
        entity['attributes'] = merged
