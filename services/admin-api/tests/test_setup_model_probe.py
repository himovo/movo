from __future__ import annotations

import json
from unittest import TestCase
from unittest.mock import patch

from app.services.setup_model_probe import probe_knowledge_model


class _Response:
    def __init__(self, body: str) -> None:
        self.body = body.encode("utf-8")

    def __enter__(self) -> "_Response":
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def read(self) -> bytes:
        return self.body


class SetupModelProbeTests(TestCase):
    def test_embedding_probe(self) -> None:
        model = {
            "capabilities": ["embedding"],
            "base_url": "https://models.example/v1",
            "model_name": "embedding-model",
            "api_key": "secret",
        }
        with patch(
            "app.services.setup_model_probe.urllib.request.urlopen",
            return_value=_Response('{"data":[{"embedding":[0.1,0.2,0.3]}]}'),
        ) as request:
            message = probe_knowledge_model(model, {"provider_type": "openai_compatible"})
        self.assertIn("3 dimensions", message)
        self.assertEqual(request.call_args.args[0].full_url, "https://models.example/v1/embeddings")
        self.assertIsNotNone(request.call_args.kwargs.get("context"))

    def test_custom_rerank_protocol(self) -> None:
        path = "/api/v1/services/rerank/text-rerank/text-rerank"
        maas = "https://instance.cn-hangzhou.maas.aliyuncs.com"
        public = "https://dashscope.aliyuncs.com"
        other = "https://models.example"
        cases = [
            (maas + path, maas + path, True),
            (maas + path + "/", maas + path, True),
            (public + "/compatible-mode/v1", public + path, True),
            (maas + "/v1", maas + "/v1/rerank", False),
            (other + "/v1", other + "/v1/rerank", False),
            (other + "/rerank", other + "/rerank", False),
            (maas + ".example" + path, maas + ".example" + path + "/rerank", False),
            (other + "/dashscope.aliyuncs.com", other + "/dashscope.aliyuncs.com/rerank", False),
        ]
        for base_url, expected_url, nested in cases:
            with self.subTest(base_url=base_url), patch("urllib.request.urlopen") as post:
                results = {"results": [{"index": 0, "relevance_score": 0.9}]}
                post.return_value = _Response(json.dumps({"output": results} if nested else results))
                model = {
                    "capabilities": ["rerank"], "base_url": base_url,
                    "model_name": "test-rerank", "api_key": "secret",
                }
                probe_knowledge_model(model, {"code": "custom-openai-compatible"})
                inputs = {"query": "MOVO", "documents": ["MOVO enterprise AI", "unrelated text"]}
                request = post.call_args.args[0]
                self.assertEqual(request.full_url, expected_url)
                expected = {"model": "test-rerank"}
                if nested:
                    expected["input"] = inputs
                    expected["parameters"] = {"return_documents": False, "top_n": 1}
                else:
                    expected.update(inputs, top_n=1)
                self.assertEqual(json.loads(request.data), expected)

    def test_qwen_rerank_probe(self) -> None:
        model = {
            "capabilities": ["rerank"],
            "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
            "model_name": "qwen3-rerank",
            "api_key": "secret",
        }
        with patch(
            "app.services.setup_model_probe.urllib.request.urlopen",
            return_value=_Response('{"output":{"results":[{"index":0,"relevance_score":0.9}]}}'),
        ) as request:
            message = probe_knowledge_model(model, {"provider_type": "openai_compatible", "code": "qwen"})
        self.assertEqual(message, "Rerank connection succeeded.")
        self.assertIn("/services/rerank/", request.call_args.args[0].full_url)
