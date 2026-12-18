"""Provision the DSH profile patch read at Runtime startup."""

from __future__ import annotations

import json
import os
from pathlib import Path
from uuid import uuid4

from .presentation_prompt import PRESENTATION_PROMPT
from .profile.runtime_storage import RuntimeStorageLocator
from .profile.storage_ownership import ensure_profile_directory_ownership


class PresentationProfileProvisioner:
    def __init__(self, storage_root: Path) -> None:
        self._storage_root = storage_root

    def ensure(self, isolation_key: str) -> None:
        digest = RuntimeStorageLocator._digest(isolation_key)
        target = self._storage_root / digest / "host-profile-home" / "cordis.patch.yml"
        patch = [{"id": "system-prompt", "config": {"personaPrefix": "", "personaSuffix": PRESENTATION_PROMPT}}]
        content = json.dumps(patch, ensure_ascii=True, indent=2) + "\n"
        target.parent.mkdir(parents=True, exist_ok=True)
        ensure_profile_directory_ownership(target.parent.parent, target.parent)
        if target.exists():
            existing = target.read_text(encoding="utf-8")
            if existing == content:
                return
            try:
                rows = json.loads(existing)
            except json.JSONDecodeError as exc:
                raise RuntimeError(f"Existing DSH profile patch is not MOVO-managed: {target}") from exc
            if not (
                isinstance(rows, list) and len(rows) == 1
                and isinstance(rows[0], dict) and rows[0].get("id") == "system-prompt"
                and isinstance(rows[0].get("config"), dict)
                and str(rows[0]["config"].get("personaSuffix", "")).startswith("MOVO response presentation (")
            ):
                raise RuntimeError(f"Existing DSH profile patch is not MOVO-managed: {target}")
        temporary = target.with_name(f".{target.name}.{uuid4().hex}.tmp")
        try:
            temporary.write_text(content, encoding="utf-8")
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
