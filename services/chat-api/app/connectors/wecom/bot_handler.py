from __future__ import annotations

import json
import logging
import re
from datetime import datetime
from typing import Any
from urllib.parse import quote, urlparse

from app.core.db import get_db
from app.core.quota_policy import QuotaExceededError, assert_quota_available
from app.core.tenant import resolve_main_id
from ..feishu.bot_handler import FeishuBotHandler
from ..identity_broker import IdentityResolutionError, resolve_or_provision_user
from ..locales import bot_text, detect_text_lang
from ..models import BOT_CONVERSATION_COLLECTION
from ..store import claim_event_once, load_tenant_policy
from .api_client import WeComRuntimeClient
from .streamer import WeComStreamer, WsStreamResponder

logger = logging.getLogger(__name__)
_AT_PREFIX_RE = re.compile(r"^@\S+\s*")


def extract_wecom_aibot_text(body: dict[str, Any]) -> str:
    msgtype = str(body.get("msgtype") or "").strip()
    raw_text = ""
    if msgtype == "text":
        text_obj = body.get("text") if isinstance(body.get("text"), dict) else {}
        raw_text = str(text_obj.get("content") or "")
    elif msgtype == "voice":
        voice_obj = body.get("voice") if isinstance(body.get("voice"), dict) else {}
        raw_text = str(voice_obj.get("content") or "")
    elif msgtype == "mixed":
        mixed = body.get("mixed") if isinstance(body.get("mixed"), dict) else {}
        parts: list[str] = []
        for item in list(mixed.get("msg_item") or []):
            if isinstance(item, dict) and item.get("msgtype") == "text":
                t_obj = item.get("text") if isinstance(item.get("text"), dict) else {}
                if t_obj.get("content"):
                    parts.append(str(t_obj["content"]))
        raw_text = "\n".join(parts)
    if str(body.get("chattype") or "") == "group":
        raw_text = _AT_PREFIX_RE.sub("", raw_text.strip())
    return raw_text.strip()


def _build_wecom_scope_key(
    *,
    chat_type: str,
    chat_id: str,
    user_id: str,
    msg_id: str,
    group_scope: str,
) -> str:
    if chat_type != "group":
        return f"p2p:{chat_id or user_id}:{user_id}"
    if group_scope == "per_message":
        return f"msg:{msg_id}:{user_id}"
    return f"group:{chat_id}:{user_id}"


class WeComBotHandler:
    """Processes inbound WeCom Intelligent Bot (WS/Webhook) and Self-Built App messages."""

    def __init__(self, connector: dict[str, Any], client: WeComRuntimeClient) -> None:
        self.connector = connector
        self.connector_id = str(connector["_id"])
        self.main_id = resolve_main_id(connector.get("main_id"))
        self.client = client

    def _deep_link(self, portal_base: str, session_id: str) -> str:
        base = portal_base.strip().rstrip("/")
        if not base or not session_id:
            return ""
        return (
            f"{base}/?sso_connector={quote(self.connector_id, safe='')}"
            f"&tenant={quote(self.main_id, safe='')}"
            f"&session_id={quote(session_id, safe='')}"
        )

    async def handle_aibot_event(
        self,
        req_id: str,
        body: dict[str, Any],
        ws_responder: WsStreamResponder | None = None,
    ) -> None:
        msg_id = str(body.get("msgid") or req_id).strip()
        if msg_id and not await claim_event_once(self.connector_id, msg_id):
            return

        from_obj = body.get("from") if isinstance(body.get("from"), dict) else {}
        ext_userid = str(from_obj.get("userid") or "").strip()
        if not ext_userid:
            return

        chat_type = "group" if str(body.get("chattype") or "") == "group" else "single"
        chat_id = str(body.get("chatid") or ext_userid).strip()
        response_url = str(body.get("response_url") or "").strip()
        prompt = extract_wecom_aibot_text(body)
        if not prompt:
            return

        bot_cfg = dict(self.connector.get("bot") or {})
        streamer = WeComStreamer(
            client=self.client,
            ws_responder=ws_responder,
            response_url=response_url,
            app_target_userid=ext_userid if chat_type == "single" else "",
            streaming_enabled=bool(bot_cfg.get("streaming_card", True)),
            lang=detect_text_lang(prompt),
        )
        await self._execute_turn(
            ext_userid=ext_userid,
            chat_type=chat_type,
            chat_id=chat_id,
            msg_id=msg_id,
            prompt=prompt,
            streamer=streamer,
        )

    async def handle_app_webhook_event(self, xml_fields: dict[str, str]) -> None:
        msg_type = str(xml_fields.get("MsgType") or "").strip().lower()
        if msg_type != "text":
            return
        msg_id = str(xml_fields.get("MsgId") or "").strip()
        if msg_id and not await claim_event_once(self.connector_id, f"app_{msg_id}"):
            return
        ext_userid = str(xml_fields.get("FromUserName") or "").strip()
        prompt = str(xml_fields.get("Content") or "").strip()
        if not ext_userid or not prompt:
            return

        bot_cfg = dict(self.connector.get("bot") or {})
        streamer = WeComStreamer(
            client=self.client,
            ws_responder=None,
            response_url="",
            app_target_userid=ext_userid,
            streaming_enabled=bool(bot_cfg.get("streaming_card", True)),
            lang=detect_text_lang(prompt),
        )
        await self._execute_turn(
            ext_userid=ext_userid,
            chat_type="single",
            chat_id=ext_userid,
            msg_id=msg_id,
            prompt=prompt,
            streamer=streamer,
        )

    async def _execute_turn(
        self,
        *,
        ext_userid: str,
        chat_type: str,
        chat_id: str,
        msg_id: str,
        prompt: str,
        streamer: WeComStreamer,
    ) -> None:
        bot_cfg = dict(self.connector.get("bot") or {})
        lang = streamer.lang
        try:
            principal = await self.client.resolve_sender_principal(ext_userid)
            user_doc = await resolve_or_provision_user(self.connector, principal)
        except IdentityResolutionError as exc:
            key = {
                "sso_user_not_provisioned": "user_not_provisioned",
                "sso_user_disabled": "user_disabled",
                "sso_member_limit_reached": "member_limit_reached",
            }.get(exc.code, "user_not_provisioned")
            await streamer.finish(bot_text(key, lang))
            return
        except Exception as exc:
            logger.warning("WeCom sender identity resolution failed: %s", exc)
            await streamer.finish(bot_text("turn_failed", lang))
            return

        movo_user_id = str(user_doc["_id"])
        db = get_db()
        scope_key = _build_wecom_scope_key(
            chat_type=chat_type,
            chat_id=chat_id,
            user_id=movo_user_id,
            msg_id=msg_id,
            group_scope=str(bot_cfg.get("group_session_scope") or "chat"),
        )

        if prompt.lower() in ("/new", "/reset"):
            await db[BOT_CONVERSATION_COLLECTION].delete_one(
                {"main_id": self.main_id, "connector_id": self.connector_id, "scope_key": scope_key}
            )
            await streamer.finish(bot_text("session_reset", lang))
            return

        try:
            await assert_quota_available(self.main_id, user_doc)
        except QuotaExceededError:
            await streamer.finish(bot_text("quota_exceeded", lang))
            return

        conv_mapping = await db[BOT_CONVERSATION_COLLECTION].find_one(
            {"main_id": self.main_id, "connector_id": self.connector_id, "scope_key": scope_key}
        )
        conversation_id = str((conv_mapping or {}).get("movo_session_id") or "") or None

        await streamer.start(bot_text("thinking", lang))
        policy = await load_tenant_policy(self.main_id)
        portal_base = str(policy.get("portal_base_url") or "")

        from app.dsh_runtime.application import dsh_runtime_application
        from app.dsh_runtime.chat_service import ConversationBusyError
        from app.dsh_runtime.conversation import ConversationRepository

        try:
            chat_svc = dsh_runtime_application.require_chat()
            safe_msg_id = re.sub(r"[^A-Za-z0-9_-]", "_", f"wc_{msg_id}")[:64] if msg_id else None
            turn = await chat_svc.prepare_turn(
                tenant_id=self.main_id,
                user_id=movo_user_id,
                conversation_id=conversation_id,
                text=prompt,
                model_instance_id=None,
                timezone_name="Asia/Shanghai",
                images=[],
                documents=[],
                knowledge_references=[],
                knowledge_qa_enabled=bool(bot_cfg.get("knowledge_qa_enabled", False)),
                claim_token=f"claim:{safe_msg_id}" if safe_msg_id else None,
                user_message_id=safe_msg_id,
            )
        except ConversationBusyError:
            await streamer.finish(bot_text("session_busy", lang))
            return
        except Exception as exc:
            logger.warning("WeCom bot prepare_turn failed: %s", exc)
            await streamer.finish(bot_text("turn_failed", lang))
            return

        await db[BOT_CONVERSATION_COLLECTION].update_one(
            {"main_id": self.main_id, "connector_id": self.connector_id, "scope_key": scope_key},
            {
                "$set": {
                    "movo_session_id": turn.conversation_id,
                    "user_id": movo_user_id,
                    "chat_id": chat_id,
                    "chat_type": "group" if chat_type == "group" else "p2p",
                    "updated_at": datetime.utcnow(),
                },
                "$setOnInsert": {"created_at": datetime.utcnow()},
            },
            upsert=True,
        )

        item_buffers: dict[str, str] = {}
        stream_artifacts: list[dict[str, Any]] = []
        final_answer = ""
        try:
            async for line in chat_svc.stream(turn, tenant_id=self.main_id, user_id=movo_user_id):
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    evt = json.loads(stripped)
                except Exception:
                    continue
                evt_type = str(evt.get("type") or "")
                item_kind = str(evt.get("item_kind") or "")
                item_id = str(evt.get("item_id") or "default")
                evt_payload = evt.get("payload") if isinstance(evt.get("payload"), dict) else {}

                if evt_type == "item.delta" and item_kind == "final_answer":
                    delta = str(evt_payload.get("text") or "")
                    if delta:
                        item_buffers[item_id] = item_buffers.get(item_id, "") + delta
                        if not evt_payload.get("provisional"):
                            await streamer.update(item_buffers[item_id])
                elif evt_type == "item.completed" and item_kind == "commentary":
                    if evt_payload.get("retract_provisional"):
                        item_buffers.pop(item_id, None)
                    comment = str(evt_payload.get("text") or "").strip()
                    if comment and not streamer.has_answer:
                        await streamer.set_status(comment)
                elif evt_type == "item.started" and item_kind == "tool" and not streamer.has_answer:
                    tool_label = str(evt_payload.get("display_name") or evt_payload.get("name") or "")
                    if tool_label:
                        await streamer.set_status(bot_text("running_tool", lang, tool=tool_label))
                elif evt_type == "item.completed" and item_kind == "artifact":
                    stream_artifacts.append(evt_payload)
                elif evt_type == "item.completed" and item_kind == "tool":
                    for art in evt_payload.get("artifacts") or []:
                        if isinstance(art, dict):
                            stream_artifacts.append(art)
                elif evt_type == "item.completed" and item_kind == "final_answer":
                    text_val = str(evt_payload.get("text") or "").strip()
                    if text_val:
                        final_answer = text_val
                        item_buffers[item_id] = text_val
        except Exception as exc:
            logger.warning("WeCom bot turn stream error: %s", exc)

        saved_msg = await ConversationRepository(db).message(
            turn.message_id, tenant_id=self.main_id, user_id=movo_user_id
        )
        if not final_answer:
            if item_buffers:
                final_answer = list(item_buffers.values())[-1]
            else:
                final_answer = str((saved_msg or {}).get("content") or "").strip()

        deliverables = FeishuBotHandler._collect_deliverables(
            stream_artifacts,
            (saved_msg or {}).get("documents") if isinstance(saved_msg, dict) else None,
        )
        fallback_links: list[str] = []
        if deliverables:
            fallback_links = await self._deliver_files(
                deliverables,
                chat_type=chat_type,
                ext_userid=ext_userid,
                portal_base=portal_base,
            )

        body_text = final_answer or bot_text("empty_answer", lang)
        if fallback_links:
            body_text = f"{body_text}\n\n" + "\n".join(fallback_links)

        deep_link = (
            self._deep_link(portal_base, turn.conversation_id)
            if bool(bot_cfg.get("open_in_movo_button", True))
            else ""
        )
        await streamer.finish(body_text, deep_link_url=deep_link)

    async def _deliver_files(
        self,
        deliverables: list[dict[str, Any]],
        *,
        chat_type: str,
        ext_userid: str,
        portal_base: str,
    ) -> list[str]:
        from app.utils.oss_uploader import ObjectStorageClient

        storage = ObjectStorageClient()
        fallback_links: list[str] = []
        base = portal_base.rstrip("/")
        for doc in deliverables:
            obj_path = str(doc.get("object_path") or "").strip()
            if not obj_path:
                continue
            file_name = str(
                doc.get("file_name")
                or doc.get("filename")
                or doc.get("title")
                or doc.get("name")
                or obj_path.rsplit("/", 1)[-1]
            ).strip() or "file"
            if "." not in file_name and "." in obj_path.rsplit("/", 1)[-1]:
                file_name = f"{file_name}.{obj_path.rsplit('.', 1)[-1]}"
            if chat_type == "single" and self.client.corp_secret and self.client.agent_id:
                try:
                    content = storage.read_bytes(obj_path)
                    if content and len(content) <= 20 * 1024 * 1024:
                        media_id = await self.client.upload_media_file(file_name, content)
                        if media_id:
                            await self.client.send_app_file(ext_userid, media_id)
                            continue
                except Exception as exc:
                    logger.warning("WeCom native file delivery failed for %s: %s", obj_path, exc)

            signed = storage.sign_url(obj_path)
            if base:
                parsed = urlparse(signed)
                if signed.startswith("/"):
                    signed = f"{base}{signed}"
                elif parsed.path:
                    query = f"?{parsed.query}" if parsed.query else ""
                    signed = f"{base}{parsed.path}{query}"
            fallback_links.append(f"- [{file_name}]({signed})")
        return fallback_links
