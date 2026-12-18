from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest

from app.connectors.dingtalk.api_client import DingTalkRuntimeClient
from app.connectors.dingtalk.bot_handler import extract_dingtalk_message_text
from app.connectors.dingtalk.card_streamer import DingTalkCardStreamer
from app.connectors.dingtalk.crypto import DingTalkCallbackCrypto
from app.connectors.dingtalk.stream_client import BOT_CALLBACK_TOPIC, DingTalkStreamWorker
from app.connectors.wecom.aibot_ws import WeComAiBotWsWorker
from app.connectors.wecom.api_client import WeComRuntimeClient
from app.connectors.wecom.bot_handler import extract_wecom_aibot_text
from app.connectors.wecom.crypto import WeComMsgCrypt
from app.connectors.wecom.streamer import WeComStreamer


@pytest.fixture
def anyio_backend():
    return "asyncio"


def test_dingtalk_authorize_url_and_callback_crypto_roundtrip():
    client = DingTalkRuntimeClient(client_id="ding_cli_01", client_secret="sec_01", corp_id="ding_corp_01")
    auth_url = client.build_authorize_url("https://test.himovo.com/", "st_abc")
    assert "login.dingtalk.com/oauth2/auth" in auth_url
    assert "client_id=ding_cli_01" in auth_url
    assert "state=st_abc" in auth_url

    aes_key = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG"
    crypto = DingTalkCallbackCrypto(token="tok_dt", aes_key=aes_key, owner_key="ding_cli_01")
    envelope = crypto.encrypt_response('{"EventType":"check_url"}', timestamp="1700000000", nonce="n123")
    decrypted = crypto.verify_and_decrypt(
        envelope["msg_signature"],
        envelope["timeStamp"],
        envelope["nonce"],
        envelope["encrypt"],
    )
    assert json.loads(decrypted)["EventType"] == "check_url"

    with pytest.raises(ValueError):
        crypto.verify_and_decrypt("bad_sig", envelope["timeStamp"], envelope["nonce"], envelope["encrypt"])


def test_wecom_authorize_url_ua_switch_and_wxbizmsgcrypt_roundtrip():
    client = WeComRuntimeClient(corp_id="ww998877", agent_id="1000005", corp_secret="sec_wc")
    workbench_url = client.build_authorize_url(
        "https://test.himovo.com/",
        "st_wx",
        user_agent="Mozilla/5.0 wxwork/4.1.20 MicroMessenger/7.0",
    )
    assert workbench_url.startswith("https://open.weixin.qq.com/connect/oauth2/authorize")
    assert "scope=snsapi_privateinfo" in workbench_url
    assert workbench_url.endswith("#wechat_redirect")

    browser_url = client.build_authorize_url(
        "https://test.himovo.com/",
        "st_pc",
        user_agent="Mozilla/5.0 Macintosh Chrome/130.0",
    )
    assert browser_url.startswith("https://login.work.weixin.qq.com/wwlogin/sso/login")
    assert "agentid=1000005" in browser_url

    aes_key = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFG"
    crypt = WeComMsgCrypt(token="wc_tok", encoding_aes_key=aes_key, allowed_receive_ids=("ww998877", "aib_01"))
    enc = crypt.encrypt('{"msgtype":"text","text":{"content":"hello"}}', receive_id="aib_01", timestamp="171", nonce="n9")
    dec = crypt.decrypt(enc["msgsignature"], enc["timestamp"], enc["nonce"], enc["encrypt"])
    assert json.loads(dec)["text"]["content"] == "hello"
    assert crypt.verify_url(enc["msgsignature"], enc["timestamp"], enc["nonce"], enc["encrypt"]) == dec


def test_dingtalk_and_wecom_message_text_extraction():
    assert extract_dingtalk_message_text({"msgtype": "text", "text": {"content": "  Analyze Q4 OKR  "}}) == "Analyze Q4 OKR"
    assert (
        extract_dingtalk_message_text(
            {"msgtype": "richText", "content": {"richText": [{"text": "Part 1 "}, {"picture": "x"}, {"text": "Part 2"}]}}
        )
        == "Part 1 Part 2"
    )
    assert (
        extract_wecom_aibot_text({"chattype": "group", "msgtype": "text", "text": {"content": "@MOVO助手 帮我总结会议纪要"}})
        == "帮我总结会议纪要"
    )
    assert (
        extract_wecom_aibot_text(
            {
                "chattype": "single",
                "msgtype": "mixed",
                "mixed": {"msg_item": [{"msgtype": "text", "text": {"content": "Hello mixed"}}]},
            }
        )
        == "Hello mixed"
    )


@pytest.mark.anyio
async def test_dingtalk_stream_worker_acks_ping_and_callback_and_streamer_fallback(monkeypatch):
    import app.connectors.dingtalk.stream_client as dt_stream_mod

    async def _noop_status(*_a: Any, **_kw: Any) -> None:
        return None

    monkeypatch.setattr(dt_stream_mod, "update_bot_runtime_status", _noop_status)
    received_events: list[dict[str, Any]] = []

    async def _on_event(evt: dict[str, Any]) -> None:
        received_events.append(evt)

    worker = DingTalkStreamWorker(
        connector_id="conn_dt",
        client=DingTalkRuntimeClient(client_id="c", client_secret="s"),
        on_event=_on_event,
    )
    sent_frames: list[dict[str, Any]] = []

    class _FakeWs:
        async def send(self, raw: str) -> None:
            sent_frames.append(json.loads(raw))

    ws = _FakeWs()
    keep_open = await worker._handle_frame(
        ws,
        json.dumps({"type": "SYSTEM", "headers": {"topic": "ping", "messageId": "m_ping"}, "data": "opaque_1"}),
    )
    assert keep_open is True
    assert sent_frames[-1]["code"] == 200 and sent_frames[-1]["data"] == "opaque_1"

    cb_frame = {
        "type": "CALLBACK",
        "headers": {"topic": BOT_CALLBACK_TOPIC, "messageId": "m_cb_1"},
        "data": json.dumps({"msgId": "dt_msg_1", "msgtype": "text", "text": {"content": "Hi"}}),
    }
    await worker._handle_frame(ws, json.dumps(cb_frame))
    await asyncio.sleep(0.02)
    assert sent_frames[-1]["headers"]["messageId"] == "m_cb_1"
    assert len(received_events) == 1 and received_events[0]["msgId"] == "dt_msg_1"

    assert await worker._handle_frame(ws, json.dumps({"type": "SYSTEM", "headers": {"topic": "disconnect"}})) is False

    # Verify DingTalkCardStreamer zero-template sessionWebhook fallback + AI Card mode
    webhook_replies: list[tuple[str, str]] = []
    card_streams: list[tuple[str, bool]] = []

    class _FakeDtClient:
        card_template_id = ""

        async def reply_via_session_webhook(self, url: str, title: str, md: str) -> None:
            webhook_replies.append((url, md))

        async def create_and_deliver_card(self, **_kw: Any) -> None:
            return None

        async def stream_card_content(self, *, out_track_id: str, content: str, is_finalize: bool = False, key: str = "content") -> None:
            card_streams.append((content, is_finalize))

    fb = DingTalkCardStreamer(
        client=_FakeDtClient(),  # type: ignore[arg-type]
        conversation_type="2",
        open_conversation_id="cid_g1",
        staff_id="staff_1",
        session_webhook="https://oapi.dingtalk.com/robot/sendBySession?session=xyz",
        throttle_seconds=0.0,
    )
    await fb.start("Thinking...")
    await fb.finish("Answer [1](#knowledge-source=x)", deep_link_url="https://test.himovo.com/?session_id=s1")
    assert len(webhook_replies) == 1
    assert "Answer [1]" in webhook_replies[0][1]
    assert "https://test.himovo.com/?session_id=s1" in webhook_replies[0][1]

    ai_client = _FakeDtClient()
    ai_client.card_template_id = "tpl_stream_01.schema"
    ai_streamer = DingTalkCardStreamer(
        client=ai_client,  # type: ignore[arg-type]
        conversation_type="1",
        open_conversation_id="cid_p1",
        staff_id="staff_1",
        throttle_seconds=0.0,
    )
    await ai_streamer.start("Thinking...")
    await ai_streamer.update("Chunk A")
    await asyncio.sleep(0.02)
    await ai_streamer.finish("Chunk A + B")
    assert card_streams[-1] == ("Chunk A + B", True)


@pytest.mark.anyio
async def test_wecom_aibot_ws_callback_and_stream_responder_reuses_req_id(monkeypatch):
    import app.connectors.wecom.aibot_ws as wc_ws_mod

    async def _noop_status(*_a: Any, **_kw: Any) -> None:
        return None

    monkeypatch.setattr(wc_ws_mod, "update_bot_runtime_status", _noop_status)
    outbound: list[dict[str, Any]] = []

    class _FakeWs:
        async def send(self, text: str) -> None:
            outbound.append(json.loads(text))

    async def _on_aibot_event(req_id: str, body: dict[str, Any], responder: Any) -> None:
        streamer = WeComStreamer(
            client=WeComRuntimeClient(corp_id="ww", agent_id="1", corp_secret="s"),
            ws_responder=responder,
            throttle_seconds=0.0,
        )
        await streamer.start("Thinking...")
        await streamer.finish(
            f"Echo: {body['text']['content']}",
            deep_link_url="https://test.himovo.com/?session_id=w1",
        )

    worker = WeComAiBotWsWorker(
        connector_id="conn_wc",
        bot_id="aib_demo",
        secret="sec_demo",
        on_event=_on_aibot_event,
    )
    await worker._handle_frame(
        _FakeWs(),
        json.dumps(
            {
                "cmd": "aibot_msg_callback",
                "headers": {"req_id": "req_callback_99"},
                "body": {
                    "msgid": "m_99",
                    "chattype": "group",
                    "chatid": "wr_group_1",
                    "from": {"userid": "zhangsan"},
                    "msgtype": "text",
                    "text": {"content": "Hello WeCom"},
                },
            }
        ),
    )
    await asyncio.sleep(0.03)
    assert len(outbound) == 2
    assert outbound[0]["cmd"] == "aibot_respond_msg"
    assert outbound[0]["headers"]["req_id"] == "req_callback_99"
    assert outbound[0]["body"]["stream"]["finish"] is False
    assert outbound[1]["headers"]["req_id"] == "req_callback_99"
    assert outbound[1]["body"]["stream"]["finish"] is True
    assert "Echo: Hello WeCom" in outbound[1]["body"]["stream"]["content"]
    assert "https://test.himovo.com/?session_id=w1" in outbound[1]["body"]["stream"]["content"]
