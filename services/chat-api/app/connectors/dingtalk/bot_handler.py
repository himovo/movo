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
from .api_client import DingTalkRuntimeClient
from .card_streamer import DingTalkCardStreamer

logger = logging.getLogger(__name__)


def extract_dingtalk_message_text(payload: dict[str, Any]) -> str:
    msgtype = str(payload.get("msgtype") or "").strip()
    if msgtype == "text":
        text_obj = payload.get("text") if isinstance(payload.get("text"), dict) else {}
        return str(text_obj.get("content") or "").strip()
    if msgtype == "richText":
        content_obj = payload.get("content") if isinstance(payload.get("content"), dict) else {}
        segs: list[str] = []
        for elem in list(content_obj.get("richText") or []):
            if isinstance(elem, dict) and elem.get("text"):
                segs.append(str(elem["text"]))
        return "".join(segs).strip()
    if msgtype in ("audio", "voice"):
        content_obj = payload.get("content") if isinstance(payload.get("content"), dict) else {}
        return str(content_obj.get("recognition") or "").strip()
    return ""


def _build_dingtalk_scope_key(
    *,
    conversation_type: str,
    conversation_id: str,
    user_id: str,
    msg_id: str,
    group_scope: str,
) -> str:
    if conversation_type != "2":
        return f"p2p:{conversation_id or user_id}:{user_id}"
    if group_scope == "per_message":
        return f"msg:{msg_id}:{user_id}"
    return f"group:{conversation_id}:{user_id}"


class DingTalkBotHandler:
    """Processes inbound DingTalk bot messages (Stream or Webhook) and streams MOVO DSH replies."""

    def __init__(self, connector: dict[str, Any], client: DingTalkRuntimeClient) -> None:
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

    async def handle_event(self, payload: dict[str, Any]) -> None:
        msg_id = str(payload.get("msgId") or "").strip()
        if msg_id and not await claim_event_once(self.connector_id, msg_id):
            return

        bot_cfg = dict(self.connector.get("bot") or {})
        conv_type = str(payload.get("conversationType") or "1").strip()
        conv_id = str(payload.get("conversationId") or "").strip()
        staff_id = str(payload.get("senderStaffId") or "").strip()
        sender_id = str(payload.get("senderId") or "").strip()
        sender_nick = str(payload.get("senderNick") or "").strip()
        sender_corp = str(payload.get("senderCorpId") or "").strip()
        session_webhook = str(payload.get("sessionWebhook") or "").strip()

        if not staff_id and not sender_id:
            return

        if conv_type == "2" and str(bot_cfg.get("group_reply_mode") or "mention_only") == "mention_only":
            in_at_list = payload.get("isInAtList")
            at_users = payload.get("atUsers")
            if in_at_list is False and not at_users:
                return

        prompt = extract_dingtalk_message_text(payload)
        if not prompt:
            return

        lang = detect_text_lang(prompt)
        streamer = DingTalkCardStreamer(
            client=self.client,
            conversation_type=conv_type,
            open_conversation_id=conv_id,
            staff_id=staff_id,
            session_webhook=session_webhook,
            streaming_enabled=bool(bot_cfg.get("streaming_card", True)),
            lang=lang,
        )

        try:
            principal = await self.client.resolve_sender_principal(
                staff_id=staff_id,
                sender_id=sender_id,
                sender_nick=sender_nick,
                corp_id=sender_corp,
            )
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
            logger.warning("DingTalk sender identity resolution failed: %s", exc)
            await streamer.finish(bot_text("turn_failed", lang))
            return

        movo_user_id = str(user_doc["_id"])
        db = get_db()
        scope_key = _build_dingtalk_scope_key(
            conversation_type=conv_type,
            conversation_id=conv_id,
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
            safe_msg_id = re.sub(r"[^A-Za-z0-9_-]", "_", f"dt_{msg_id}")[:64] if msg_id else None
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
            logger.warning("DingTalk bot prepare_turn failed: %s", exc)
            await streamer.finish(bot_text("turn_failed", lang))
            return

        await db[BOT_CONVERSATION_COLLECTION].update_one(
            {"main_id": self.main_id, "connector_id": self.connector_id, "scope_key": scope_key},
            {
                "$set": {
                    "movo_session_id": turn.conversation_id,
                    "user_id": movo_user_id,
                    "chat_id": conv_id,
                    "chat_type": "group" if conv_type == "2" else "p2p",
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
            logger.warning("DingTalk bot turn stream error: %s", exc)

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
                conversation_type=conv_type,
                open_conversation_id=conv_id,
                staff_id=staff_id,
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
        conversation_type: str,
        open_conversation_id: str,
        staff_id: str,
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
            try:
                content = storage.read_bytes(obj_path)
                if content and len(content) <= 20 * 1024 * 1024 and (conversation_type == "2" or staff_id):
                    media_id = await self.client.upload_media_file(file_name, content)
                    if media_id:
                        await self.client.send_robot_file(
                            conversation_type=conversation_type,
                            open_conversation_id=open_conversation_id,
                            staff_id=staff_id,
                            media_id=media_id,
                            file_name=file_name,
                        )
                        continue
            except Exception as exc:
                logger.warning("DingTalk native file delivery failed for %s: %s", obj_path, exc)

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
