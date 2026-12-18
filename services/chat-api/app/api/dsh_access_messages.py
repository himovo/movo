"""Localized fixed access denial for desktop code capabilities."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def _desktop_automation_locales() -> dict[str, dict[str, str]]:
    locale_path = Path(__file__).resolve().parents[1] / "i18n" / "desktop_automation.locale.json"
    return json.loads(locale_path.read_text(encoding="utf-8"))


def code_capability_denied(accept_language: str | None) -> str:
    language = (accept_language or "zh").split(",", 1)[0].split(";", 1)[0].strip().lower()
    if language.startswith("en"):
        return "Code generation is not enabled for your position role; this task was not run"
    return "当前岗位未开通代码生成能力，本次任务未执行"


def desktop_automation_capability_denied(accept_language: str | None) -> str:
    language = (accept_language or "zh").split(",", 1)[0].split(";", 1)[0].strip().lower()
    table = _desktop_automation_locales()
    bucket = table["en"] if language.startswith("en") else table["zh"]
    return bucket["desktop_automation_denied"]
