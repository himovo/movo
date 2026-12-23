"""Generate question aliases that point back to original evidence chunks."""

from __future__ import annotations

import json
import time
import urllib.request
from typing import Any

from app.services.knowledge_usage import record_usage
from app.services.model_center_runtime import resolve_model_instance


def generate_questions(chunk: dict[str, Any], config: dict[str, Any]) -> list[str]:
    settings = dict(config.get("questionGeneration") or {})
    if not settings.get("enabled"):
        return []
    model_id = str(settings.get("modelInstanceId") or "")
    if not model_id:
        return []
    runtime = resolve_model_instance(str(config.get("_mainId") or ""), model_id, "chat")
    base_url = runtime["baseUrl"]
    model_name = runtime["modelName"]
    is_azure = runtime["providerType"] == "azure_openai"
    if is_azure:
        version = runtime["apiVersion"] or "2025-04-01-preview"
        url = f"{base_url}/openai/deployments/{model_name}/chat/completions?api-version={version}"
        headers = {"api-key": runtime["apiKey"]}
    else:
        url = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
        headers = {"Authorization": f"Bearer {runtime['apiKey']}"}
    count = min(5, max(1, int(settings.get("questionCount") or 3)))
    body: dict[str, Any] = {
        "messages": [
            {"role": "system", "content": f"Write up to {count} distinct questions a user could ask that this passage directly answers. Return only a JSON array of strings. Do not invent facts."},
            {"role": "user", "content": str(chunk.get("contextual_text") or chunk.get("text") or "")[:6000]},
        ],
        "temperature": 0,
    }
    if not is_azure:
        body["model"] = model_name
    request = urllib.request.Request(
        url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={**headers, "Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    started = time.time()
    with urllib.request.urlopen(request, timeout=30) as response:
        result = json.load(response)
    record_usage(str(config.get("_mainId") or ""), "knowledge_questions", model_id, model_name, started, result)
    content = str(result["choices"][0]["message"]["content"] or "").strip()
    if content.startswith("```"):
        content = content.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    parsed = json.loads(content)
    if not isinstance(parsed, list):
        return []
    unique: list[str] = []
    for value in parsed:
        question = str(value or "").strip()
        if 4 <= len(question) <= 250 and question not in unique:
            unique.append(question)
    return unique[:count]
