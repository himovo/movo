"""Map verbatim Wiki source quotes to independent text units."""

import re
from typing import Any


def source_units(text: str) -> list[tuple[int, int, str]]:
    units: list[tuple[int, int, str]] = []
    offset = 0
    lines = text.splitlines(keepends=True)
    for index, line in enumerate(lines):
        stripped = line.strip()
        next_line = lines[index + 1].strip() if index + 1 < len(lines) else ""
        table_header = stripped.startswith("|") and bool(re.fullmatch(r"[|:\-\s]+", next_line))
        if (not stripped or stripped.startswith("#") or table_header
                or bool(re.fullmatch(r"[|:\-\s]+", stripped)) or stripped.endswith((":", "\uff1a"))):
            offset += len(line)
            continue
        if stripped.startswith(("|", "- ", "* ", "+ ")):
            units.append((offset, offset + len(line), stripped))
        else:
            start = 0
            for match in re.finditer(r"[\u3002\uff01\uff1f!?]+|(?<!\d)\.|\.(?!\d)", line):
                end = match.end()
                part = line[start:end].strip()
                if part:
                    units.append((offset + start, offset + end, part))
                start = end
            part = line[start:].strip()
            if part:
                units.append((offset + start, offset + len(line), part))
        offset += len(line)
    return units


def supported_units(quotes: Any, chunks: dict[str, str]) -> set[str] | None:
    if not isinstance(quotes, list) or not quotes:
        return None
    supported: set[str] = set()
    for item in quotes:
        if not isinstance(item, dict):
            return None
        chunk_id = str(item.get("chunkId") or "")
        quote = str(item.get("quote") or "").strip()
        source = chunks.get(chunk_id)
        if not source or not quote or quote not in source:
            return None
        start = source.index(quote)
        end = start + len(quote)
        matched = [unit for unit_start, unit_end, unit in source_units(source)
                   if start < unit_end and end > unit_start]
        if not matched:
            return None
        supported.update(re.sub(r"\s+", " ", unit).strip() for unit in matched)
    return supported
