"""Translate DSH model calls to ASKAI's existing configured-model clients."""

from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable
import re
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr

from app.enterprise_capabilities.data.script_environment_help import SCRIPT_WORKSPACE_SYSTEM_INSTRUCTION
from app.memory.context import with_reference
from app.llm.base import BaseLLMClient
from app.llm.stream_metrics import StreamMetrics
from app.llm.configured_models import (
    ModelConfigError,
    build_llm_client_from_config,
    get_model_config,
)
from app.llm.types import Message, Role

from .context_guard import check_tool_budget, input_budget, is_context_overflow
from .message_compat import collect_tool_images, normalize_tool_history
from .reasoning import resolve_turn_config
from .stream_guard import EmptyModelStreamError, nonempty_model_stream
from .token import ModelGatewayClaims
from .tool_schema import to_openai_chat_tools
from .tool_diagnostics import log_tool_error, log_tool_offer, log_tool_result
from .tool_visibility import visible_tools


class ModelGatewayRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    profileVersion: str = Field(min_length=1)
    modelInstanceId: str = Field(min_length=1)
    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    system: str | None = None
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]] | None = None
    maxTokens: int | None = Field(default=None, ge=1)
    sessionId: str | None = None
    knowledgeQaEnabled: bool = False
    imageRefs: bool = False
    _input_budget: int = PrivateAttr(default=0)
    _turn_scope: dict = PrivateAttr(default_factory=dict)


class ModelGatewayResponse(BaseModel):
    text: str
    usage: dict[str, int] = Field(default_factory=dict)
    model_instance_id: str
    model_name: str


class ModelGatewayFailure(RuntimeError):
    def __init__(self, code: str, message: str, *, retryable: bool) -> None:
        super().__init__(message)
        self.code = code
        self.retryable = retryable


ClientFactory = Callable[[str, str, ModelGatewayRequest, str], Awaitable[BaseLLMClient]]


class ModelGatewayService:
    def __init__(self, client_factory: ClientFactory | None = None) -> None:
        self._client_factory = client_factory or self._configured_client

    async def generate(
        self,
        request: ModelGatewayRequest,
        claims: ModelGatewayClaims,
    ) -> ModelGatewayResponse:
        self._validate_scope(request, claims)
        try:
            client = await self._client_factory(claims.model_instance_id, claims.tenant_id, request, claims.user_id)
            kwargs: dict[str, Any] = {}
            if request.maxTokens:
                kwargs["max_tokens"] = request.maxTokens
            tools = await visible_tools(
                request.tools, session_id=request.sessionId or "", tenant_id=claims.tenant_id,
                messages=request.messages,
                knowledge_only=request.knowledgeQaEnabled, local_attachments=bool(request._turn_scope.get("local_attachments")),
            )
            if tools:
                kwargs["tools"] = to_openai_chat_tools(tools)
                kwargs["tool_choice"] = "auto"
            messages = await with_reference(request, claims, self._messages(request, provider_tools=kwargs.get("tools")))
            log_tool_offer(session_id=request.sessionId or "", profile_version=request.profileVersion,
                           model_id=request.modelInstanceId, model_name=request.model,
                           incoming=request.tools, visible=tools, knowledge_only=request.knowledgeQaEnabled)
            check_tool_budget(messages, kwargs.get("tools"), request._input_budget)
            response = await client.ainvoke(messages, **kwargs)
        except ModelConfigError as exc:
            raise ModelGatewayFailure(
                "model_configuration_invalid",
                self._safe_message(exc),
                retryable=False,
            ) from exc
        except Exception as exc:
            code, retryable = self._classify_provider_failure(exc)
            raise ModelGatewayFailure(code, self._safe_message(exc), retryable=retryable) from exc
        content = response.content
        text = content if isinstance(content, str) else str(content or "")
        usage = self._usage(response.usage or {})
        return ModelGatewayResponse(
            text=text,
            usage=usage,
            model_instance_id=claims.model_instance_id,
            model_name=request.model,
        )

    async def stream(
        self,
        request: ModelGatewayRequest,
        claims: ModelGatewayClaims,
    ) -> AsyncIterator[dict[str, Any]]:
        """Prepare an authenticated provider stream and expose incremental chunks."""
        self._validate_scope(request, claims)
        metrics = StreamMetrics(request.sessionId, request.model)
        try:
            events = await self._prepare_stream(request, claims, metrics)
        except Exception:
            metrics.log("prepare_error")
            raise
        metrics.mark("prepared_ms")
        return metrics.observe(events)

    async def _prepare_stream(
        self, request: ModelGatewayRequest, claims: ModelGatewayClaims, metrics: StreamMetrics,
    ) -> AsyncIterator[dict[str, Any]]:
        try:
            client = await self._client_factory(claims.model_instance_id, claims.tenant_id, request, claims.user_id)
        except ModelConfigError as exc:
            raise ModelGatewayFailure(
                "model_configuration_invalid", self._safe_message(exc), retryable=False
            ) from exc
        except Exception as exc:
            code, retryable = self._classify_provider_failure(exc)
            raise ModelGatewayFailure(code, self._safe_message(exc), retryable=retryable) from exc

        kwargs: dict[str, Any] = {}
        if request.maxTokens:
            kwargs["max_tokens"] = request.maxTokens
        tools = await visible_tools(
            request.tools, session_id=request.sessionId or "", tenant_id=claims.tenant_id,
            messages=request.messages,
            knowledge_only=request.knowledgeQaEnabled, local_attachments=bool(request._turn_scope.get("local_attachments")),
        )
        if tools:
            kwargs["tools"] = to_openai_chat_tools(tools)
            kwargs["tool_choice"] = "auto"
        messages = await with_reference(request, claims, self._messages(request, provider_tools=kwargs.get("tools")))
        log_tool_offer(session_id=request.sessionId or "", profile_version=request.profileVersion,
                       model_id=request.modelInstanceId, model_name=request.model,
                       incoming=request.tools, visible=tools, knowledge_only=request.knowledgeQaEnabled)

        async def iterator() -> AsyncIterator[dict[str, Any]]:
            usage: dict[str, int] = {}
            tool_calls: dict[int, dict[str, str]] = {}
            raw_count = 0
            saw_text = False
            try:
                check_tool_budget(messages, kwargs.get("tools"), request._input_budget)
                async for chunk in nonempty_model_stream(client, messages, kwargs, model=request.model, metrics=metrics):
                    content = chunk.content
                    text = content if isinstance(content, str) else str(content or "")
                    if text:
                        saw_text = True
                        yield {"type": "text-delta", "text": text}
                    for raw_call in list(chunk.tool_calls or []):
                        if not isinstance(raw_call, dict):
                            continue
                        raw_count += 1
                        index = int(raw_call.get("index") or 0)
                        current = tool_calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
                        current["id"] = str(raw_call.get("id") or current["id"])
                        current["name"] = str(raw_call.get("name") or (raw_call.get("function") or {}).get("name") or current["name"])
                        if "arguments" in raw_call:
                            current["arguments"] = str(raw_call.get("arguments") or "{}")
                        else:
                            current["arguments"] += str(raw_call.get("arguments_delta") or "")
                    if chunk.usage:
                        usage = self._usage(chunk.usage)
                valid_calls = [tool_calls[index] for index in sorted(tool_calls)
                               if tool_calls[index]["id"] and tool_calls[index]["name"]]
                incomplete_calls = [tool_calls[index] for index in sorted(tool_calls)
                                    if not tool_calls[index]["id"] or not tool_calls[index]["name"]]
                log_tool_result(session_id=request.sessionId or "", model_id=request.modelInstanceId,
                                saw_text=saw_text, raw_count=raw_count, calls=valid_calls,
                                incomplete_calls=incomplete_calls)
                if not saw_text and not valid_calls:
                    raise EmptyModelStreamError("Model returned no usable text or tool calls")
                for call in valid_calls:
                    yield {"type": "tool-call", **call}
                if usage:
                    yield {"type": "usage", "usage": usage}
                yield {"type": "finish", "reason": {"kind": "tool-calls" if valid_calls else "stop"}}
            except Exception as exc:
                code, retryable = (
                    ("empty_model_response", True)
                    if isinstance(exc, EmptyModelStreamError)
                    else self._classify_provider_failure(exc)
                )
                # Tool fragments are buffered here, so the Host cannot detect them.
                if (saw_text or raw_count) and code in {"model_transport", "model_timeout"}:
                    retryable = False
                log_tool_error(session_id=request.sessionId or "", model_id=request.modelInstanceId, code=code)
                yield {
                    "type": "error",
                    "error": {
                        "code": code,
                        "message": self._safe_message(exc),
                        "retryable": retryable,
                    },
                }

        return iterator()

    @staticmethod
    async def _configured_client(
        model_instance_id: str,
        tenant_id: str,
        request: ModelGatewayRequest,
        user_id: str,
    ) -> BaseLLMClient:
        config = await get_model_config(model_instance_id, tenant_id)
        if config is None:
            raise ModelConfigError("模型配置不存在")
        if config.get("model_name"):
            request._input_budget = input_budget(config, request.maxTokens)
        config, message_id = await resolve_turn_config(config, tenant_id, user_id, request.sessionId, model_instance_id, metadata=request._turn_scope)
        return build_llm_client_from_config(
            config,
            streaming=True,
            stage="dsh_agent_turn",
            intent="chat",
            output_spec={
                "main_id": tenant_id,
                "user_id": user_id,
                "model_instance_id": model_instance_id,
                "session_id": request.sessionId or "",
                "message_id": message_id,
                "profile_version": request.profileVersion,
            },
        )

    @staticmethod
    def _validate_scope(request: ModelGatewayRequest, claims: ModelGatewayClaims) -> None:
        if request.profileVersion != claims.profile_version:
            raise ModelGatewayFailure("profile_scope_mismatch", "profile scope mismatch", retryable=False)
        if request.modelInstanceId != claims.model_instance_id:
            raise ModelGatewayFailure("model_scope_mismatch", "model scope mismatch", retryable=False)
        if request.provider != "askai-model-gateway":
            raise ModelGatewayFailure("provider_scope_mismatch", "provider scope mismatch", retryable=False)

    @staticmethod
    def _messages(
        request: ModelGatewayRequest, *, provider_tools: list[dict[str, Any]] | None = None,
    ) -> list[Message]:
        result: list[Message] = []
        system = request.system or ""
        if request._turn_scope.get("desktop_code"):
            system += (
                "\nDesktop project files and local attachments are only accessible to native desktop tools. "
                "For tasks reading these files use the local shell or file tools, including for follow-ups. "
                "Do not reconstruct input data or send it to remote scripts. If blocked, report the limitation. "
                "run_script executes on a separate server. Its returned downloads are already delivered "
                "and cannot be opened by local tools or presented as local files."
            )
        if any(tool["function"]["name"] == "run_script" for tool in provider_tools or []):
            system = "\n\n".join(filter(None, (system, SCRIPT_WORKSPACE_SYSTEM_INSTRUCTION)))
        if system:
            result.append(Message(role=Role.SYSTEM, content=system))
        tool_images = []
        for raw in normalize_tool_history(request.messages):
            role_value = str(raw.get("role") or "user")
            try:
                role = Role(role_value)
            except ValueError:
                role = Role.USER
            content = raw.get("content")
            if role == Role.TOOL:
                # DSH v4 sends a first-class tool message; older sessions put
                # the same call id inside a user-role tool-result block below.
                source = raw.get("source") if isinstance(raw.get("source"), dict) else {}
                call_id = str(raw.get("toolCallId") or raw.get("tool_call_id") or source.get("callId") or "")
                if not call_id:
                    raise ValueError("DSH tool message is missing toolCallId")
                if isinstance(content, list):
                    text = "\n".join(
                        str(block.get("text") or "")
                        for block in content
                        if isinstance(block, dict) and block.get("type") == "text"
                    )
                else:
                    text = str(content or "")
                collect_tool_images(tool_images, call_id, content)
                result.append(Message(role=Role.TOOL, content=text, tool_call_id=call_id))
                continue
            if isinstance(content, list):
                blocks = [block for block in content if isinstance(block, dict)]
                tool_results = [block for block in blocks if block.get("type") == "tool-result"]
                if tool_results:
                    for block in tool_results:
                        collect_tool_images(tool_images, block["toolCallId"], block.get("content"))
                        result_text = "\n".join(
                            str(item.get("text") or "")
                            for item in list(block.get("content") or [])
                            if isinstance(item, dict) and item.get("type") == "text"
                        )
                        result.append(Message(
                            role=Role.TOOL,
                            content=result_text,
                            tool_call_id=str(block.get("toolCallId") or block.get("tool_call_id") or ""),
                        ))
                    continue
                text = "\n".join(str(block.get("text") or "") for block in blocks if block.get("type") == "text")
                image_blocks = [block for block in blocks if block.get("type") == "image_url"]
                calls = [
                    {
                        "id": str(block.get("id") or ""),
                        "type": "function",
                        "function": {
                            "name": str(block.get("name") or ""),
                            "arguments": str(block.get("arguments") or "{}"),
                        },
                    }
                    for block in blocks if block.get("type") == "tool-call"
                ]
            else:
                text = str(content or "")
                calls = []
                image_blocks = []
            # Keep parallel tool replies contiguous before forwarding their images.
            if tool_images:
                result.append(Message(role=Role.USER, content=tool_images))
                tool_images = []
            content: Any = ([{"type": "text", "text": text}, *image_blocks] if image_blocks and role == Role.USER else text)
            result.append(Message(role=role, content=content, tool_calls=calls or None))
        if tool_images:
            result.append(Message(role=Role.USER, content=tool_images))
        return result

    @staticmethod
    def _usage(raw: dict[str, Any]) -> dict[str, int]:
        input_tokens = int(raw.get("inputTokens") or raw.get("prompt_tokens") or 0)
        output_tokens = int(raw.get("outputTokens") or raw.get("completion_tokens") or 0)
        result = {"inputTokens": input_tokens, "outputTokens": output_tokens}
        cache = int(raw.get("cacheReadTokens") or raw.get("cache_read_tokens") or 0)
        reasoning = int(raw.get("reasoningTokens") or raw.get("reasoning_tokens") or 0)
        if cache:
            result["cacheReadTokens"] = cache
        if reasoning:
            result["reasoningTokens"] = reasoning
        return result

    @staticmethod
    def _classify_provider_failure(exc: Exception) -> tuple[str, bool]:
        if isinstance(exc, (httpx.TimeoutException, TimeoutError)):
            return "model_timeout", True
        if isinstance(exc, (httpx.RemoteProtocolError, httpx.ReadError)):
            return "model_transport", True
        text = str(exc).lower()
        if is_context_overflow(exc):
            return "context_window_exceeded", False
        if any(value in text for value in ("401", "403", "unauthorized", "api key", "authentication")):
            return "model_authentication_failed", False
        if any(value in text for value in ("insufficient quota", "balance", "credits exhausted")):
            return "model_quota_exhausted", False
        if any(value in text for value in ("429", "rate limit")):
            return "model_rate_limited", True
        if any(value in text for value in ("timeout", "timed out")):
            return "model_timeout", True
        return "model_provider_failed", True

    @staticmethod
    def _safe_message(exc: Exception) -> str:
        message = str(exc)[:2000]
        message = re.sub(r"\bsk-[A-Za-z0-9_-]{8,}\b", "[REDACTED]", message)
        message = re.sub(
            r"(?i)\b(api[_ -]?key|authorization|bearer)(\s*[:=]?\s*)[^\s,;]+",
            r"\1\2[REDACTED]",
            message,
        )
        return message or "model provider request failed"
