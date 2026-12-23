"""Model Center chat client for Wiki jobs."""

from functools import partial

import json
import time
import re
import urllib.request
from urllib.error import HTTPError
from typing import Any

from app.services.knowledge_usage import record_usage
from app.services.model_center_runtime import resolve_model_instance
from app.services.model_request_error import ModelRequestError


def call_json(main_id: str, model_id: str, system: str, user: str, *, timeout: int = 120, stage: str = "knowledge_wiki") -> dict[str, Any]:
    runtime = resolve_model_instance(main_id, model_id, "chat")
    base = runtime["baseUrl"]
    model = runtime["modelName"]
    if runtime["providerType"] == "azure_openai":
        version = runtime["apiVersion"] or "2025-04-01-preview"
        url = f"{base}/openai/deployments/{model}/chat/completions?api-version={version}"
        headers = {"api-key": runtime["apiKey"]}
    else:
        url = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
        headers = {"Authorization": f"Bearer {runtime['apiKey']}"}
    body = {"messages": [{"role": "system", "content": system}, {"role": "user", "content": user}], "temperature": 0}
    if runtime["providerType"] != "azure_openai":
        body["model"] = model
    request = urllib.request.Request(
        url, data=json.dumps(body, ensure_ascii=False).encode(),
        headers={**headers, "Content-Type": "application/json", "Accept": "application/json"}, method="POST",
    )
    started = time.time()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            result = json.load(response)
    except HTTPError as exc:
        raise ModelRequestError(exc.code) from exc
    record_usage(main_id, stage, model_id, model, started, result)
    text = str(result["choices"][0]["message"]["content"] or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.I)
    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError("Wiki model must return a JSON object")
    return parsed


call_graph_json = partial(call_json, stage="knowledge_graph")
