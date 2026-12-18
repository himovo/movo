"""Validate and select source-grounded Wiki extraction candidates."""

import re
import unicodedata
from typing import Any

from app.services.wiki_evidence import supported_units


ROLES = {"primary", "major", "secondary"}


def _key(value: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value).casefold())


def merge_candidate(candidates: dict[tuple[str, str], dict[str, Any]], raw: dict[str, Any],
                    kind: str, segment: list[dict[str, str]]) -> None:
    """Accept only candidates with verbatim evidence in the current segment."""
    name = str(raw.get("name") or "").strip()
    role = str(raw.get("role") or "").strip()
    if not name or role not in ROLES or kind not in {"entity", "concept"}:
        return
    source = {item["id"]: item["text"] for item in segment}
    quotes = raw.get("evidenceQuotes") if isinstance(raw.get("evidenceQuotes"), list) else []
    units: set[str] = set()
    quote_ids: set[str] = set()
    for quote in quotes:
        supported = supported_units([quote], source)
        if supported:
            units.update(supported)
            quote_ids.add(str(quote["chunkId"]))
    if not units:
        return
    key = (kind, _key(name))
    raw_aliases = raw.get("aliases") if isinstance(raw.get("aliases"), list) else []
    aliases = [str(alias).strip() for alias in raw_aliases
               if isinstance(alias, str) and alias.strip()][:20]
    entry = candidates.setdefault(key, {
        "kind": kind, "name": name, "aliases": aliases,
        "description": str(raw.get("description") or "")[:1000],
        "details": str(raw.get("details") or "")[:300],
        "roles": set(), "evidenceUnits": set(), "evidenceChunkIds": set(),
        "chunkIds": set(),
    })
    entry["aliases"] = sorted(set(entry["aliases"] + aliases))
    if len(str(raw.get("details") or "")) > len(entry["details"]):
        entry["details"] = str(raw["details"])[:300]
    entry["roles"].add(role)
    entry["evidenceUnits"].update(units)
    entry["evidenceChunkIds"].update(quote_ids)
    entry["chunkIds"].update(quote_ids)


def eligible(candidate: dict[str, Any], granularity: str, document_title: str) -> bool:
    """Apply document-wide granularity before any page-writing model calls."""
    units = candidate["evidenceUnits"]
    if not units:
        return False
    if granularity == "exhaustive":
        return True
    name = _key(candidate["name"])
    named_in_title = len(name) >= 3 and name in _key(document_title)
    primary = "primary" in candidate["roles"] and named_in_title
    if granularity == "focused":
        return primary or ("major" in candidate["roles"] and len(units) >= 2)
    return primary or len(units) >= 2 or len(candidate["chunkIds"]) >= 2
