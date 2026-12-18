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
from ..identity_broker import IdentityResolutionError, resolve_or_provision_user
from ..locales import bot_text, detect_text_lang
from ..models import BOT_CONVERSATION_COLLECTION
from ..store import claim_event_once, load_tenant_policy
from .api_client import FeishuRuntimeClient
from .card_streamer import FeishuCardStreamer

logger = logging.getLogger(__name__)
_MENTION_TOKEN_RE = re.compile(r"@_user_\d+\s*")


def extract_feishu_message_text(message_type: str, content_raw: str) -> str:
    try:
        parsed = json.loads(content_raw or "{}")
    except Exception:
        return ""
    if message_type == "text":
        return _MENTION_TOKEN_RE.sub("", str(parsed.get("text") or "")).strip()
    if message_type == "post":
        blocks = parsed.get("content")
        if not isinstance(blocks, list):
            for locale_block in parsed.values():
                if isinstance(locale_block, dict) and isinstance(locale_block.get("content"), list):
                    blocks = locale_block["content"]
                    break
        lines: list[str] = []
        title = str(parsed.get("title") or "").strip()
        if title:
            lines.append(title)
        for paragraph in list(blocks or []):
            if not isinstance(paragraph, list):
                continue
            segs: list[str] = []
            for elem in paragraph:
                if isinstance(elem, dict) and elem.get("tag") in ("text", "a"):
                    segs.append(str(elem.get("text") or ""))
            line = _MENTION_TOKEN_RE.sub("", "".join(segs)).strip()
            if line:
                lines.append(line)
        return "\n".join(lines).strip()
    return ""


def _bot_was_mentioned(mentions: list[dict[str, Any]], bot_open_id: str) -> bool:
    if not mentions:
        return False
    if not bot_open_id:
        return True
    for item in mentions:
        if not isinstance(item, dict):
            continue
        id_obj = item.get("id")
        if isinstance(id_obj, dict) and str(id_obj.get("open_id") or "") == bot_open_id:
            return True
    return False


def _build_scope_key(
    *,
    chat_type: str,
    chat_id: str,
    user_id: str,
    message: dict[str, Any],
    group_scope: str,
) -> str:
    if chat_type == "p2p":
        return f"p2p:{chat_id}:{user_id}"
    if group_scope == "per_message":
        return f"msg:{message.get('message_id') or ''}:{user_id}"
    if group_scope == "thread":
        thread_anchor = str(
            message.get("thread_id") or message.get("root_id") or message.get("message_id") or ""
        )
        return f"thread:{chat_id}:{thread_anchor}:{user_id}"
    return f"group:{chat_id}:{user_id}"


class FeishuBotHandler:
    """Processes inbound Feishu im.message.receive_v1 events and streams MOVO DSH replies."""

    def __init__(self, connector: dict[str, Any], client: FeishuRuntimeClient) -> None:
        self.connector = connector
        self.connector_id = str(connector["_id"])
        self.main_id = resolve_main_id(connector.get("main_id"))
        self.client = client
        self._bot_open_id: str | None = None

    async def _ensure_bot_open_id(self) -> str:
        if self._bot_open_id is not None:
            return self._bot_open_id
        try:
            info = await self.client.get_bot_info()
            self._bot_open_id = str(info.get("open_id") or "")
        except Exception:
            self._bot_open_id = ""
        return self._bot_open_id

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
        header = payload.get("header") if isinstance(payload.get("header"), dict) else {}
        event_type = str(header.get("event_type") or payload.get("type") or "")
        if event_type != "im.message.receive_v1":
            return

        event = payload.get("event") if isinstance(payload.get("event"), dict) else {}
        sender = event.get("sender") if isinstance(event.get("sender"), dict) else {}
        if str(sender.get("sender_type") or "") != "user":
            return

        message = event.get("message") if isinstance(event.get("message"), dict) else {}
        message_id = str(message.get("message_id") or "")
        event_id = str(header.get("event_id") or message_id)
        if not await claim_event_once(self.connector_id, message_id or event_id):
            return

        bot_cfg = dict(self.connector.get("bot") or {})
        chat_id = str(message.get("chat_id") or "")
        chat_type = str(message.get("chat_type") or "p2p")
        if not chat_id:
            return

        if chat_type != "p2p" and str(bot_cfg.get("group_reply_mode") or "mention_only") == "mention_only":
            bot_open_id = await self._ensure_bot_open_id()
            mentions = list(message.get("mentions") or [])
            if not _bot_was_mentioned(mentions, bot_open_id):
                return

        prompt = extract_feishu_message_text(
            str(message.get("message_type") or ""),
            str(message.get("content") or ""),
        )
        if not prompt:
            return

        lang = detect_text_lang(prompt)
        reply_to = message_id if chat_type != "p2p" else ""
        reply_in_thread = chat_type != "p2p" and bool(message.get("thread_id") or message.get("root_id"))
        streamer = FeishuCardStreamer(
            client=self.client,
            chat_id=chat_id,
            reply_to_message_id=reply_to,
            reply_in_thread=reply_in_thread,
            streaming_enabled=bool(bot_cfg.get("streaming_card", True)),
            lang=lang,
        )

        sender_id = sender.get("sender_id") if isinstance(sender.get("sender_id"), dict) else {}
        open_id = str(sender_id.get("open_id") or "").strip()
        ext_uid = str(sender_id.get("user_id") or "").strip()
        union_id = str(sender_id.get("union_id") or "").strip()
        tenant_key = str(sender.get("tenant_key") or header.get("tenant_key") or "").strip()

        try:
            principal = await self.client.resolve_sender_principal(
                open_id=open_id,
                user_id=ext_uid,
                union_id=union_id,
                tenant_key=tenant_key,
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
            logger.warning("Feishu sender identity resolution failed: %s", exc)
            await streamer.finish(bot_text("turn_failed", lang))
            return

        movo_user_id = str(user_doc["_id"])
        db = get_db()
        scope_key = _build_scope_key(
            chat_type=chat_type,
            chat_id=chat_id,
            user_id=movo_user_id,
            message=message,
            group_scope=str(bot_cfg.get("group_session_scope") or "thread"),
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
            safe_msg_id = re.sub(r"[^A-Za-z0-9_-]", "_", f"fs_{message_id}")[:64] if message_id else None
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
            logger.warning("Feishu bot prepare_turn failed: %s", exc)
            await streamer.finish(bot_text("turn_failed", lang))
            return

        await db[BOT_CONVERSATION_COLLECTION].update_one(
            {"main_id": self.main_id, "connector_id": self.connector_id, "scope_key": scope_key},
            {
                "$set": {
                    "movo_session_id": turn.conversation_id,
                    "user_id": movo_user_id,
                    "chat_id": chat_id,
                    "chat_type": chat_type,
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
            logger.warning("Feishu bot turn stream error: %s", exc)

        saved_msg = await ConversationRepository(db).message(
            turn.message_id, tenant_id=self.main_id, user_id=movo_user_id
        )
        if not final_answer:
            if item_buffers:
                final_answer = list(item_buffers.values())[-1]
            else:
                final_answer = str((saved_msg or {}).get("content") or "").strip()

        deliverables = self._collect_deliverables(
            stream_artifacts,
            (saved_msg or {}).get("documents") if isinstance(saved_msg, dict) else None,
        )
        fallback_links: list[str] = []
        if deliverables:
            fallback_links = await self._deliver_files(
                deliverables,
                chat_id=chat_id,
                reply_to=reply_to,
                reply_in_thread=reply_in_thread,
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

    @staticmethod
    def _collect_deliverables(
        stream_artifacts: list[dict[str, Any]],
        saved_documents: Any,
    ) -> list[dict[str, Any]]:
        merged: dict[str, dict[str, Any]] = {}
        candidates = list(stream_artifacts)
        if isinstance(saved_documents, list):
            candidates.extend(d for d in saved_documents if isinstance(d, dict))
        for item in candidates:
            if str(item.get("lifecycle") or "").lower() == "intermediate":
                continue
            if str(item.get("visibility") or "").lower() == "internal":
                continue
            obj_path = str(item.get("object_path") or "").strip()
            if not obj_path:
                continue
            merged[obj_path] = item
        return list(merged.values())

    async def _deliver_files(
        self,
        deliverables: list[dict[str, Any]],
        *,
        chat_id: str,
        reply_to: str,
        reply_in_thread: bool,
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
                if content and len(content) <= 30 * 1024 * 1024:
                    file_key = await self.client.upload_file(file_name, content)
                    if file_key:
                        await self.client.send_file_message(
                            chat_id=chat_id,
                            file_key=file_key,
                            reply_to_message_id=reply_to,
                            reply_in_thread=reply_in_thread,
                        )
                        continue
            except Exception as exc:
                logger.warning("Feishu native file delivery failed for %s: %s", obj_path, exc)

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
