"""Normalize administrator-defined relationship labels before graph extraction."""

import unicodedata


def normalize_relation_types(values: list[str]) -> list[str]:
    if not 1 <= len(values) <= 40:
        raise ValueError("Select between one and forty relation types")
    result: list[str] = []
    seen: set[str] = set()
    for value in values:
        label = unicodedata.normalize("NFKC", value).strip()
        if (not 1 <= len(label) <= 40 or not any(char.isalpha() for char in label)
                or any(not (char.isalnum() or char in " _-") for char in label)):
            raise ValueError("Relation types must be short names containing only letters, numbers, spaces, underscores, or hyphens")
        identity = label.casefold()
        if identity not in seen:
            seen.add(identity)
            result.append(label)
    return result
