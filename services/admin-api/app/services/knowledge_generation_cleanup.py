"""Remove inactive index generations after a successful document switch."""

from __future__ import annotations

import json
import urllib.request
from typing import Any

from app.core.config import settings


def cleanup_remote_vectors(
    *, document_id: str, main_id: str, active_generation_id: str,
    config: dict[str, Any],
) -> int:
    base_url = str(settings.document_processing_base_url or "").rstrip("/")
    payload = {
        "documentId": document_id, "mainId": main_id,
        "activeGenerationId": active_generation_id, "config": config,
    }
    request = urllib.request.Request(
        f"{base_url}/api/vectors/documents/cleanup",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {settings.document_processing_service_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        result = json.load(response)
    return int(result.get("deleted") or 0)
