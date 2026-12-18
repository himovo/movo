"""Request-local streaming timings. Never retain messages, tool arguments or provider bodies."""
from __future__ import annotations

from contextvars import ContextVar
import json
import logging
from time import perf_counter
from uuid import uuid4

current_metrics: ContextVar[StreamMetrics | None] = ContextVar("llm_stream_metrics", default=None)
LOG = logging.getLogger(__name__)


class StreamMetrics:
    def __init__(self, session, model):
        self.start = perf_counter()
        self.fields = dict(request_id=uuid4().hex, session_id=session, model=model, attempts=0)
        self.tokens = {}
        self.provider_start = None
        self.provider_seconds = 0.0
        self.wait_seconds = 0.0
        self.opening = False
        self.paused = 0.0

    def mark(self, name):
        if name not in self.fields:
            self.fields[name] = round((perf_counter() - self.start) * 1000, 2)

    def begin_provider(self, options):
        self.opening = True
        self.provider_start = perf_counter()
        self.mark("provider_start_ms")
        body = options.get("extra_body") or {}
        if not isinstance(body, dict):
            return
        self.fields["reasoning_options"] = "configured" if body else "provider_default"
        effort = body.get("reasoning_effort")
        thinking = body.get("thinking")
        if isinstance(thinking, dict):
            thinking = thinking.get("type")
        if thinking is None:
            thinking = body.get("enable_thinking")
        if effort in ("none", "minimal", "low", "medium", "high", "xhigh", "max"):
            self.fields["reasoning_effort"] = effort
        if isinstance(thinking, bool) or thinking in ("enabled", "disabled", "auto", "adaptive"):
            self.fields["thinking"] = thinking
        if type(body.get("thinking_budget")) is int:
            self.fields["thinking_budget"] = body["thinking_budget"]

    async def provider_chunks(self, stream):
        # Includes opening the HTTP stream, excludes downstream pauses and processing.
        self.opening = False
        started = self.provider_start
        iterator = aiter(stream)
        while True:
            try:
                chunk = await anext(iterator)
            except StopAsyncIteration:
                return
            finally:
                self.wait_seconds += perf_counter() - started
            yield chunk
            started = perf_counter()

    def provider_chunk(self, raw):
        self.mark("first_chunk_ms")
        if not isinstance(raw, dict):
            return
        choices = raw.get("choices") or []
        if not isinstance(choices, list) or (choices and not isinstance(choices[0], dict)):
            return
        delta = (choices[0].get("delta") or {}) if choices else {}
        if not isinstance(delta, dict):
            delta = {}
        if delta.get("reasoning_content") or delta.get("reasoning"):
            self.mark("first_reasoning_ms")
        if delta.get("content") or delta.get("tool_calls"):
            self.mark("first_output_ms")
        usage = raw.get("usage") or {}
        if not isinstance(usage, dict) or not usage:
            return
        details = usage.get("completion_tokens_details") or {}
        prompt = usage.get("prompt_tokens_details") or {}
        details = details if isinstance(details, dict) else {}
        prompt = prompt if isinstance(prompt, dict) else {}
        for key, value in (
            ("input_tokens", usage.get("prompt_tokens")),
            ("output_tokens", usage.get("completion_tokens")),
            ("reasoning_tokens", details.get("reasoning_tokens", usage.get("reasoning_tokens"))),
            ("cached_tokens", prompt.get("cached_tokens", usage.get("prompt_cache_hit_tokens"))),
        ):
            if type(value) is int and value >= 0:
                self.tokens[key] = value

    def end_provider(self):
        if self.provider_start is None:
            return
        elapsed = perf_counter() - self.provider_start
        if self.opening:
            self.wait_seconds += elapsed
        self.provider_seconds += elapsed
        self.provider_start = None
        for key, value in self.tokens.items():
            self.fields[key] = self.fields.get(key, 0) + value
        self.tokens.clear()

    def log(self, status):
        self.end_provider()
        self.mark("total_ms")
        if "provider_start_ms" in self.fields:
            self.fields["upstream_wait_ms"] = round(self.wait_seconds * 1000, 2)
            self.fields["provider_stream_ms"] = round(self.provider_seconds * 1000, 2)
            if self.wait_seconds and "output_tokens" in self.fields and status == "ok":
                self.fields["output_tokens_per_wait_s"] = round(self.fields["output_tokens"] / self.wait_seconds, 2)
        self.fields["downstream_wait_ms"] = round(self.paused * 1000, 2)
        LOG.info("model_gateway_perf %s", json.dumps(dict(self.fields, status=status), ensure_ascii=True))

    async def observe(self, events):
        status = "cancelled"
        try:
            while True:
                # Do not carry the measurement context across an outward yield.
                token = current_metrics.set(self)
                try:
                    event = await anext(events, None)
                finally:
                    current_metrics.reset(token)
                if event is None:
                    break
                if event["type"] == "error":
                    status = "error"
                elif event["type"] == "finish":
                    status = "ok"
                elif event["type"] in ("tool-call", "text-delta"):
                    self.mark("first_emit_ms")
                sent = perf_counter()
                yield event
                self.paused += perf_counter() - sent
        except Exception:
            status = "error"
            raise
        finally:
            self.log(status)
            await events.aclose()
