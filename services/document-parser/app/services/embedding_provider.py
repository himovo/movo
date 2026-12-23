from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
from typing import Any

from app.core.config import settings
from app.services.knowledge_usage import record_usage
from app.services.model_center_runtime import ModelCenterConfigError, resolve_model_instance


class EmbeddingProviderError(RuntimeError):
    pass


_BATCH_LIMIT_PATTERNS = (
    re.compile(r"should not be larger than\s+(\d+)", re.IGNORECASE),
    re.compile(r"(?:maximum|max)\s+batch\s+size(?:\s+is|:)?\s+(\d+)", re.IGNORECASE),
)


def _batch_limit_from_error(error: Exception) -> int | None:
    message = str(error)
    for pattern in _BATCH_LIMIT_PATTERNS:
        match = pattern.search(message)
        if match:
            limit = int(match.group(1))
            return limit if limit > 0 else None
    return None


def embed_texts(texts: list[str], config: dict[str, Any]) -> list[list[float]]:
    embedding_config = dict(config.get("embedding") or {})
    provider = str(embedding_config.get("provider") or "model_center")
    if provider == "model_center":
        try:
            runtime = resolve_model_instance(
                str(config.get("_mainId") or ""),
                str(embedding_config.get("modelInstanceId") or ""),
                "embedding",
            )
        except ModelCenterConfigError as exc:
            raise EmbeddingProviderError(str(exc)) from exc
        return _model_center_embed_texts(
            texts,
            runtime=runtime, main_id=str(config.get("_mainId") or ""),
            model_id=str(embedding_config.get("modelInstanceId") or ""),
            batch_size=int(embedding_config.get("batchSize") or 32),
            timeout=int(embedding_config.get("timeoutSeconds") or 30),
        )
    if provider != "default_azure":
        raise EmbeddingProviderError(f"不支持的 embedding provider: {provider}")
    return _azure_embed_texts(
        texts, main_id=str(config.get("_mainId") or ""),
        batch_size=int(embedding_config.get("batchSize") or 32),
        timeout=int(embedding_config.get("timeoutSeconds") or 30),
    )


def embed_query(query: str, config: dict[str, Any]) -> list[float]:
    embeddings = embed_texts([query], config)
    if not embeddings:
        raise EmbeddingProviderError("embedding service returned empty result")
    return embeddings[0]


def _azure_embed_texts(texts: list[str], *, batch_size: int, timeout: int, main_id: str = "") -> list[list[float]]:
    endpoint = settings.azure_embedding_endpoint.rstrip("/")
    deployment = settings.azure_embedding_deployment_name.strip()
    api_key = settings.azure_embedding_api_key.strip()
    api_version = settings.azure_embedding_api_version.strip() or "2025-04-01-preview"
    if not endpoint or not deployment or not api_key:
        raise EmbeddingProviderError("Azure embedding 配置不完整，请设置 endpoint、deployment 和 API Key")

    results: list[list[float]] = []
    batch = max(1, min(batch_size, 256))
    for start in range(0, len(texts), batch):
        current = texts[start : start + batch]
        payload = json.dumps({"input": current}, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(
            f"{endpoint}/openai/deployments/{deployment}/embeddings?api-version={api_version}",
            data=payload,
            headers={
                "api-key": api_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
        started = time.time()
        body = _open_json_with_retry(request, timeout=timeout)
        record_usage(main_id, "knowledge_embedding", "", deployment, started, body)
        data = body.get("data")
        if not isinstance(data, list):
            raise EmbeddingProviderError("Azure embedding 返回格式不正确")
        ordered = sorted(data, key=lambda item: int(item.get("index") or 0))
        for item in ordered:
            embedding = item.get("embedding")
            if not isinstance(embedding, list):
                raise EmbeddingProviderError("Azure embedding 缺少 embedding 字段")
            results.append([float(value) for value in embedding])
    return results


def _model_center_embed_texts(
    texts: list[str], *, runtime: dict[str, str], batch_size: int, timeout: int,
    main_id: str = "", model_id: str = "",
) -> list[list[float]]:
    base_url = runtime["baseUrl"]
    model_name = runtime["modelName"]
    api_key = runtime["apiKey"]
    if not base_url or not model_name:
        raise EmbeddingProviderError("模型中心 embedding 的 Base URL 或模型 ID 为空")
    is_azure = runtime["providerType"] == "azure_openai"
    if is_azure:
        api_version = runtime["apiVersion"] or "2025-04-01-preview"
        url = f"{base_url}/openai/deployments/{model_name}/embeddings?api-version={api_version}"
        headers = {"api-key": api_key, "Content-Type": "application/json", "Accept": "application/json"}
    else:
        url = base_url if base_url.endswith("/embeddings") else f"{base_url}/embeddings"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
    results: list[list[float]] = []
    batch = max(1, min(batch_size, 256))
    start = 0
    while start < len(texts):
        current = texts[start : start + batch]
        payload: dict[str, Any] = {"input": current}
        if not is_azure:
            payload["model"] = model_name
        request = urllib.request.Request(
            url,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        started = time.time()
        try:
            body = _open_json_with_retry(request, timeout=timeout)
        except EmbeddingProviderError as exc:
            # OpenAI-compatible providers do not expose a standard batch-limit
            # capability. If one reports its limit, honor it and retry the same
            # slice instead of making deployments hard-code provider specifics.
            reported_limit = _batch_limit_from_error(exc)
            if reported_limit is None or reported_limit >= len(current):
                raise
            batch = min(batch, reported_limit)
            continue
        record_usage(main_id, "knowledge_embedding", model_id, model_name, started, body)
        data = body.get("data")
        if not isinstance(data, list):
            raise EmbeddingProviderError("模型中心 embedding 返回格式不正确")
        for item in sorted(data, key=lambda value: int(value.get("index") or 0)):
            embedding = item.get("embedding")
            if not isinstance(embedding, list):
                raise EmbeddingProviderError("模型中心 embedding 缺少 embedding 字段")
            results.append([float(value) for value in embedding])
        start += len(current)
    return results


def _open_json_with_retry(request: urllib.request.Request, *, timeout: int) -> dict[str, Any]:
    attempts = 3
    last_exc: Exception | None = None
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                raw = response.read().decode("utf-8")
                body = json.loads(raw) if raw else {}
                return body if isinstance(body, dict) else {}
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise EmbeddingProviderError(f"Embedding 请求失败: HTTP {exc.code} {detail[:500]}") from exc
        except urllib.error.URLError as exc:
            last_exc = exc
            if attempt >= attempts - 1:
                break
            time.sleep(0.4 * (attempt + 1))
    raise EmbeddingProviderError(f"Embedding 调用失败: {last_exc}") from last_exc
