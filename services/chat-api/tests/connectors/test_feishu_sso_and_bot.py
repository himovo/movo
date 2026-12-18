from __future__ import annotations

from typing import Any

import pytest

mongomock = pytest.importorskip("mongomock")

from app.connectors import identity_broker, store
from app.connectors.feishu.api_client import FeishuApiError
from app.connectors.feishu.bot_handler import _bot_was_mentioned, extract_feishu_message_text
from app.connectors.feishu.card_streamer import FeishuCardStreamer, sanitize_feishu_markdown
from app.connectors.feishu.pbbp2 import (
    FRAME_METHOD_DATA,
    Pbbp2Frame,
    Pbbp2Header,
    build_ping_frame,
    decode_frame,
    encode_frame,
)
from app.connectors.feishu.ws_client import _FragmentAssembler
from app.connectors.models import ExternalPrincipal


class _AsyncCursor:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = list(rows)

    def sort(self, key_or_list: Any, direction: int = 1) -> "_AsyncCursor":
        if isinstance(key_or_list, list):
            for k, d in reversed(key_or_list):
                self._rows.sort(key=lambda r: r.get(k) or 0, reverse=(d < 0))
        else:
            self._rows.sort(key=lambda r: r.get(key_or_list) or 0, reverse=(direction < 0))
        return self

    def limit(self, n: int) -> "_AsyncCursor":
        self._rows = self._rows[:n]
        return self

    async def to_list(self, length: int = 1000) -> list[dict[str, Any]]:
        return self._rows[:length]


class _AsyncCollection:
    def __init__(self, col: Any) -> None:
        self._col = col

    async def find_one(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.find_one(*args, **kwargs)

    def find(self, *args: Any, **kwargs: Any) -> _AsyncCursor:
        return _AsyncCursor(list(self._col.find(*args, **kwargs)))

    async def insert_one(self, doc: dict[str, Any]) -> Any:
        return self._col.insert_one(doc)

    async def insert_many(self, docs: list[dict[str, Any]]) -> Any:
        return self._col.insert_many(docs)

    async def update_one(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.update_one(*args, **kwargs)

    async def update_many(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.update_many(*args, **kwargs)

    async def delete_one(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.delete_one(*args, **kwargs)

    async def delete_many(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.delete_many(*args, **kwargs)

    async def count_documents(self, query: dict[str, Any]) -> int:
        return self._col.count_documents(query)

    async def find_one_and_delete(self, query: dict[str, Any]) -> Any:
        return self._col.find_one_and_delete(query)

    async def find_one_and_update(self, *args: Any, **kwargs: Any) -> Any:
        return self._col.find_one_and_update(*args, **kwargs)


class _AsyncDb:
    def __init__(self) -> None:
        self.raw = mongomock.MongoClient().feishu_runtime

    def __getattr__(self, name: str) -> _AsyncCollection:
        return _AsyncCollection(self.raw[name])

    def __getitem__(self, name: str) -> _AsyncCollection:
        return _AsyncCollection(self.raw[name])


@pytest.fixture
def anyio_backend():
    return "asyncio"


def test_pbbp2_binary_frame_roundtrip_and_fragment_assembler():
    original = Pbbp2Frame(
        seq_id=1024,
        log_id=987654321,
        service=334455,
        method=FRAME_METHOD_DATA,
        headers=[
            Pbbp2Header(key="type", value="event"),
            Pbbp2Header(key="message_id", value="msg_001"),
            Pbbp2Header(key="sum", value="2"),
            Pbbp2Header(key="seq", value="0"),
        ],
        payload_encoding="json",
        payload_type="application/json",
        payload=b'{"header":{"event_type":"im.message.receive_v1"}}',
        log_id_new="trace_xyz",
    )
    wire = encode_frame(original)
    decoded = decode_frame(wire)
    assert decoded.seq_id == 1024
    assert decoded.log_id == 987654321
    assert decoded.service == 334455
    assert decoded.method == FRAME_METHOD_DATA
    assert decoded.header_map()["message_id"] == "msg_001"
    assert decoded.payload == original.payload
    assert decoded.log_id_new == "trace_xyz"

    ping = decode_frame(build_ping_frame(77))
    assert ping.service == 77 and ping.header_map()["type"] == "ping"

    assembler = _FragmentAssembler()
    assert assembler.push("m1", 3, 0, b"partA-") is None
    assert assembler.push("m1", 3, 2, b"partC") is None
    assert assembler.push("m1", 3, 1, b"partB-") == b"partA-partB-partC"


def test_feishu_message_extraction_and_mention_detection():
    assert extract_feishu_message_text("text", '{"text":"@_user_1  Summarize MOVO architecture "}') == "Summarize MOVO architecture"
    post_json = (
        '{"title":"Weekly Question","content":[[{"tag":"at","user_id":"ou_bot"},'
        '{"tag":"text","text":"@_user_1 Compare RAG and Graph"}]]}'
    )
    assert extract_feishu_message_text("post", post_json) == "Weekly Question\nCompare RAG and Graph"
    mentions = [{"key": "@_user_1", "id": {"open_id": "ou_bot_123"}}]
    assert _bot_was_mentioned(mentions, "ou_bot_123") is True
    assert _bot_was_mentioned(mentions, "ou_other") is False
    assert sanitize_feishu_markdown("Fact [1](#knowledge-source=doc%3Ac1) verified.") == "Fact [1] verified."


@pytest.mark.anyio
async def test_identity_broker_merges_existing_employee_and_jit_provisions_new_user(monkeypatch):
    db = _AsyncDb()
    monkeypatch.setattr(identity_broker, "get_db", lambda: db)
    monkeypatch.setattr(store, "get_db", lambda: db)

    async def _fake_root(_main_id: str) -> str:
        res = db.raw.org_units.insert_one({"main_id": _main_id, "code": "root", "name": "Root", "status": "active"})
        return str(res.inserted_id)

    monkeypatch.setattr(identity_broker, "_ensure_root_department", _fake_root)
    db.raw.organizations.insert_one({"main_id": "movo_t1", "org_name": "Xinghai Corp", "edition": "community"})
    synced_dept = db.raw.org_units.insert_one(
        {"main_id": "movo_t1", "connector_id": "conn_fs", "source_dept_id": "od_ai", "name": "AI Dept", "status": "active"}
    )
    preexisting = db.raw.end_users.insert_one(
        {
            "main_id": "movo_t1",
            "name": "Li Ming",
            "mobile": "13800138000",
            "email": "liming@xinghai.com",
            "employee_no": "EMP-0821",
            "status": "active",
            "source": "local",
        }
    )

    connector = {
        "_id": "conn_fs",
        "main_id": "movo_t1",
        "provider": "feishu",
        "name": "Feishu HQ",
        "sso": {"enabled": True, "auto_provision": True, "sync_profile_on_login": True},
    }

    merged_user = await identity_broker.resolve_or_provision_user(
        connector,
        ExternalPrincipal(
            provider="feishu",
            provider_user_id="ou_liming",
            open_id="ou_liming",
            union_id="on_liming",
            name="Li Ming",
            mobile="+86 138-0013-8000",
        ),
    )
    assert str(merged_user["_id"]) == str(preexisting.inserted_id)
    assert db.raw.end_users.count_documents({"main_id": "movo_t1"}) == 1

    jit_user = await identity_broker.resolve_or_provision_user(
        connector,
        ExternalPrincipal(
            provider="feishu",
            provider_user_id="ou_alice",
            open_id="ou_alice",
            name="Alice Wang",
            email="alice@xinghai.com",
            department_external_ids=("od_ai",),
        ),
    )
    assert jit_user["name"] == "Alice Wang"
    assert jit_user["primary_org_id"] == str(synced_dept.inserted_id)
    assert db.raw.end_users.count_documents({"main_id": "movo_t1"}) == 2
    assert db.raw.employee_position_roles.count_documents({"main_id": "movo_t1", "user_id": str(jit_user["_id"])}) == 1


@pytest.mark.anyio
async def test_card_streamer_cardkit_sequence_and_classic_fallback():
    calls: list[tuple[str, Any]] = []

    class _CardKitClient:
        async def create_streaming_card(self, schema: dict[str, Any]) -> str:
            calls.append(("create", schema["config"]["streaming_mode"]))
            return "card_001"

        async def send_card_message(self, **kwargs: Any) -> str:
            calls.append(("send", kwargs["card_content"]))
            return "om_001"

        async def stream_card_element(self, card_id: str, element_id: str, content: str, sequence: int) -> None:
            calls.append(("stream", (card_id, element_id, content, sequence)))

        async def update_card_settings(self, card_id: str, settings_payload: dict[str, Any], sequence: int) -> None:
            calls.append(("settings", (card_id, settings_payload["config"]["streaming_mode"], sequence)))

        async def append_card_elements(self, card_id: str, elements: list[dict[str, Any]], sequence: int) -> None:
            calls.append(("append", (card_id, elements, sequence)))

    streamer = FeishuCardStreamer(client=_CardKitClient(), chat_id="oc_1", throttle_seconds=0.0)  # type: ignore[arg-type]
    await streamer.start("Thinking...")
    await streamer.update("Hello")
    await streamer.finish("Hello world [1](#knowledge-source=d%3Ac)", deep_link_url="http://movo.local/?session_id=s1")

    stream_seqs = [entry[1][3] for entry in calls if entry[0] == "stream"]
    settings_seq = [entry[1][2] for entry in calls if entry[0] == "settings"]
    append_seq = [entry[1][2] for entry in calls if entry[0] == "append"]
    assert stream_seqs == [1, 2]
    assert settings_seq == [3]
    assert append_seq == [4]
    final_stream_text = [entry[1][2] for entry in calls if entry[0] == "stream"][-1]
    assert "Hello world [1]" in final_stream_text
    appended_md = [el["content"] for entry in calls if entry[0] == "append" for el in entry[1][1] if el.get("tag") == "markdown"][0]
    assert "http://movo.local/?session_id=s1" in appended_md

    fallback_calls: list[str] = []

    class _NoCardKitPermClient:
        async def create_streaming_card(self, _schema: dict[str, Any]) -> str:
            raise FeishuApiError(99991672, "permission denied", "cardkit/v1/cards")

        async def send_card_message(self, **_kwargs: Any) -> str:
            fallback_calls.append("send_classic")
            return "om_classic"

        async def patch_interactive_message(self, _msg_id: str, _card: dict[str, Any]) -> None:
            fallback_calls.append("patch_classic")

    fb_streamer = FeishuCardStreamer(client=_NoCardKitPermClient(), chat_id="oc_1", throttle_seconds=0.0)  # type: ignore[arg-type]
    await fb_streamer.start("Thinking...")
    await fb_streamer.finish("Fallback answer")
    assert fallback_calls == ["send_classic", "patch_classic"]


def test_runtime_registry_separates_community_and_enterprise_iam_extensions(monkeypatch):
    from app.connectors.runtime_registry import RuntimeConnectorRegistry
    from app.product import extensions as ext_module
    from app.product.extensions import ProductExtension

    reg_community = RuntimeConnectorRegistry()
    assert reg_community.get_sso("oidc") is None

    class _EnterpriseOidcAdapter:
        provider = "oidc"

        def build_authorize_url(self, connector, redirect_uri, state):
            return f"https://idp.example.com/authorize?state={state}"

        async def exchange_code(self, connector, code):
            raise NotImplementedError

    fake_ext = ProductExtension(
        extension_id="askai.cloud",
        edition="cloud",
        features={"enterpriseIamConnectors": True},
        sso_providers=(_EnterpriseOidcAdapter(),),
    )
    monkeypatch.setattr("app.connectors.runtime_registry.get_product_extension", lambda: fake_ext)
    reg_enterprise = RuntimeConnectorRegistry()
    oidc = reg_enterprise.get_sso("oidc")
    assert oidc is not None
    assert oidc.build_authorize_url({}, "http://movo/", "st_1") == "https://idp.example.com/authorize?state=st_1"
    void = ext_module
    assert void is not None
