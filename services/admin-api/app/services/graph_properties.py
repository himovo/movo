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
