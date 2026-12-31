"""Atomic immutable ASKAI binding for a Session already created by Desktop DSH."""

from __future__ import annotations

from dataclasses import dataclass
from time import time
from typing import Any
from uuid import uuid4

from .desktop_terminal import TERMINALS, event_cursor, reconcile_terminal, terminal_status
from app.memory.turn import prepare_memory

from app.dsh_runtime.bindings import KernelBindingRepository
from app.dsh_runtime.conversation import ConversationRepository
from app.dsh_runtime.profile.service import RuntimeProfilePublisher


@dataclass(frozen=True)
class DesktopSessionIdentity:
    runtime_id: str
    kernel_session_id: str
    dsh_workspace_id: str
    profile_version: str
    model_instance_id: str
    device_id: str
    source_workspace_id: str
    preset_id: str = "code"
    git_branch: str | None = None
    source_ref: str | None = None
    base_commit: str | None = None
    detached_head: bool = False
    execution_mode: str = "local"
    worktree: bool = False


class DesktopCodeBindingService:
    """Commits all execution identity fields together; never accepts a filesystem path."""

    def __init__(
        self,
        conversations: ConversationRepository,
        bindings: KernelBindingRepository,
        profiles: RuntimeProfilePublisher,
        *,
        kernel_version: str,
    ) -> None:
        self._conversations = conversations
        self._bindings = bindings
        self._profiles = profiles
        self._kernel_version = kernel_version

    async def commit(
        self,
        *,
        tenant_id: str,
        user_id: str,
        identity: DesktopSessionIdentity,
        title: str,
    ) -> dict[str, Any]:
        existing = await self._bindings.by_kernel_session(
            identity.kernel_session_id, tenant_id=tenant_id, user_id=user_id
        )
        if existing is not None:
            self._assert_same(existing, identity)
            return existing

        profile = await self._profiles.get(identity.profile_version)
        if (
            profile.tenant_id != tenant_id
            or profile.subject_user_id != user_id
            or profile.model_instance_id != identity.model_instance_id
        ):
            raise ValueError("desktop Session does not match its published Runtime Profile")
        if identity.preset_id not in {"code", "askai-desktop-native"}:
            raise ValueError(f"unsupported desktop preset: {identity.preset_id}")
        if identity.preset_id == "code" and (not identity.dsh_workspace_id or not identity.source_workspace_id):
            raise ValueError("Code Session requires workspace identifiers")
        default_title = "Desktop task" if identity.preset_id == "askai-desktop-native" else "Code task"
        conversation = await self._conversations.create(
            tenant_id=tenant_id,
            user_id=user_id,
            title=title.strip()[:120] or default_title,
        )
        conversation_id = str(conversation["_id"])
        try:
            return await self._bindings.create(
                tenant_id=tenant_id,
                user_id=user_id,
                conversation_id=conversation_id,
                kernel_session_id=identity.kernel_session_id,
                runtime_id=identity.runtime_id,
                profile_version=identity.profile_version,
                model_instance_id=identity.model_instance_id,
                kernel_version=self._kernel_version,
                preset_id=identity.preset_id,
                execution_location="desktop",
                dsh_workspace_id=identity.dsh_workspace_id or None,
                device_id=identity.device_id,
                source_workspace_id=identity.source_workspace_id or None,
                git_branch=identity.git_branch,
                source_ref=identity.source_ref,
                base_commit=identity.base_commit,
                detached_head=identity.detached_head,
                execution_mode=identity.execution_mode,
                worktree=identity.worktree,
            )
        except Exception:
            await self._conversations.delete_if_empty(
                conversation_id, tenant_id=tenant_id, user_id=user_id
            )
            raise

    async def resolve(
        self, *, tenant_id: str, user_id: str, device_id: str, conversation_id: str,
    ) -> dict[str, Any] | None:
        binding = await self._bindings.current(
            conversation_id, tenant_id=tenant_id, user_id=user_id
        )
        if (
            binding is None
            or str(binding.get("execution_location") or "") != "desktop"
            or str(binding.get("user_id") or "") != user_id
        ):
            return None
        if str(binding.get("device_id") or "") != device_id:
            raise ValueError("Code Session belongs to another desktop device")
        return binding

    async def replace(self, **values):
        return await self._bindings.create(kernel_version=self._kernel_version, **values)

    async def rebind_runtime(
        self, *, tenant_id: str, user_id: str, device_id: str,
        conversation_id: str, profile_version: str, runtime_id: str,
    ) -> None:
        binding = await self.resolve(
            tenant_id=tenant_id, user_id=user_id, device_id=device_id,
            conversation_id=conversation_id,
        )
        if binding is None:
            raise LookupError("desktop_code_session_not_found")
        if str(binding.get("profile_version") or "") != profile_version:
            raise ValueError("Runtime Profile changed; Code Session cannot be resumed")
        await self._bindings.update_runtime(str(binding["binding_id"]), runtime_id=runtime_id)

    async def update_git_state(
        self, *, tenant_id: str, user_id: str, device_id: str,
        kernel_session_id: str, git_branch: str, head_commit: str,
    ) -> None:
        binding = await self._owned_binding(
            tenant_id=tenant_id, user_id=user_id, device_id=device_id,
            kernel_session_id=kernel_session_id,
        )
        await self._bindings.update_git_state(
            str(binding["binding_id"]), git_branch=git_branch, head_commit=head_commit,
        )

    async def start_turn(
        self, *, tenant_id: str, user_id: str, device_id: str,
        kernel_session_id: str, text: str, message_id: str,
        local_files: list[dict[str, Any]] | None = None,
        after_cursor: int | None = None,
        reasoning_level: str | None = None,
    ) -> dict[str, Any]:
        binding = await self._owned_binding(
            tenant_id=tenant_id, user_id=user_id, device_id=device_id,
            kernel_session_id=kernel_session_id,
        )
        previous = binding.get("active_turn") or {}
        previous_id = previous.get("message_id")
        if previous_id and previous.get("status") == "running":
            prior = await self._conversations.message(previous_id, tenant_id=tenant_id, user_id=user_id)
            if prior:
                await reconcile_terminal(self._conversations, self._bindings, binding, previous_id,
                                         prior.get("execution_events") or [], tenant_id=tenant_id, user_id=user_id)
        source_tag = (
            "desktop_dsh_native"
            if str(binding.get("preset_id") or "code") == "askai-desktop-native"
            else "desktop_dsh_code"
        )
        request_id = f"desktop-turn-{uuid4()}"
        claimed = await self._bindings.claim_turn(
            str(binding["binding_id"]), message_id=message_id, request_id=request_id,
            turn_metadata={"source": source_tag, "initiator_user_id": user_id,
                           **({"local_attachments": True} if local_files else {}),
                           **({"after_cursor": after_cursor} if after_cursor is not None else {}),
                           **({"reasoning_level": reasoning_level} if reasoning_level else {})},
            turn_context={"is_command": True} if text.lstrip().startswith("/") else {},
        )
        if claimed is None:
            raise ValueError("another Code turn is already running")
        conversation_id = str(binding["conversation_id"])
        try:
            await self._conversations.append_message(
                conversation_id=conversation_id, tenant_id=tenant_id, user_id=user_id,
                role="user", content=text, message_id=f"user-{message_id}",
                **({"documents": local_files} if local_files else {}),
            )
            await self._conversations.append_message(
                conversation_id=conversation_id, tenant_id=tenant_id, user_id=user_id,
                role="assistant", content="", message_id=message_id, desktop_run=True,
            )
            await self._conversations.mark_active_run(
                conversation_id=conversation_id, tenant_id=tenant_id, user_id=user_id,
                message_id=message_id, run_id=request_id,
            )
        except Exception:
            await self._bindings.finish_turn(
                str(binding["binding_id"]), message_id=message_id, status="failed"
            )
            raise
        await prepare_memory(claimed, user_id, text, message_id)
        return {"conversation_id": conversation_id, "message_id": message_id}

    async def project_events(
        self, *, tenant_id: str, user_id: str, device_id: str,
        kernel_session_id: str, message_id: str, events: list[dict[str, Any]],
    ) -> dict[str, Any]:
        binding = await self._owned_binding(
            tenant_id=tenant_id, user_id=user_id, device_id=device_id,
            kernel_session_id=kernel_session_id,
        )
        active = dict(binding.get("active_turn") or {})
        if str(active.get("message_id") or "") != message_id:
            raise ValueError("desktop projection does not match the active Code turn")
        current = await self._conversations.message(
            message_id, tenant_id=tenant_id, user_id=user_id
        )
        if current is None:
            raise LookupError("assistant_message_not_found")
        existing = list(current.get("execution_events") or [])
        if terminal_status(existing) or active.get("status") in TERMINALS.values():
            await reconcile_terminal(self._conversations, self._bindings, binding, message_id, existing,
                                     tenant_id=tenant_id, user_id=user_id)
            return {"cursor": max(map(event_cursor, existing), default=0), "terminal": True}
        from .steering.projection import snapshot_rows
        existing = snapshot_rows(existing, True, current.get("steering_drafts"))
        merged = self._merge_events(existing, events)
        first_end = next((i for i, event in enumerate(merged) if event.get("type") in TERMINALS), None)
        if first_end is not None:
            merged = merged[:first_end + 1]
        content = self._final_content(merged)
        public = {}
        if first_end is not None and active.get("evidence_bundles"):
            from app.enterprise_capabilities.evidence import ExecutionEvidenceRepository
            from .evidence_projection import build_execution_evidence_event, project_execution_evidence

            public = project_execution_evidence(
                ExecutionEvidenceRepository.from_turn(active), evidence_id=f"evidence-{message_id}", answer=content,
            )
            if public:
                evidence = build_execution_evidence_event(message_id=message_id, payload=public)
                cursor = event_cursor(merged[first_end])
                evidence.update(stream_seq=cursor, stream_seq_end=cursor)
                merged.insert(first_end, evidence)
        await self._conversations.update_assistant_projection(
            message_id=message_id, tenant_id=tenant_id, user_id=user_id,
            content=content, execution_events=merged, desktop_revision=int(current.get("desktop_revision") or 0),
            **({"evidence_bundles": [public]} if public else {}),
        )
        approval_state: dict[str, bool] = {}
        for event in merged:
            if event.get("item_kind") != "approval" or not event.get("item_id"):
                continue
            approval_state[str(event["item_id"])] = event.get("type") == "item.started"
        await self._conversations.set_pending_approval_count(
            conversation_id=str(binding["conversation_id"]), tenant_id=tenant_id,
            user_id=user_id, message_id=message_id,
            count=0 if first_end is not None else sum(1 for pending in approval_state.values() if pending),
        )
        cursor = max(map(event_cursor, merged), default=0)
        await self._bindings.advance_cursor(str(binding["binding_id"]), cursor)
        terminal = await reconcile_terminal(self._conversations, self._bindings, binding, message_id, merged,
                                            tenant_id=tenant_id, user_id=user_id)
        return {"cursor": cursor, "terminal": terminal is not None}

    async def cancel_turn(
        self, *, tenant_id: str, user_id: str, device_id: str,
        kernel_session_id: str, reason: str, expected_message_id: str | None = None,
    ) -> dict[str, Any]:
        """Idempotently close the server projection after Desktop confirmed cancellation."""
        binding = await self._owned_binding(
            tenant_id=tenant_id, user_id=user_id, device_id=device_id,
            kernel_session_id=kernel_session_id,
        )
        active = dict(binding.get("active_turn") or {})
        message_id = str(active.get("message_id") or "")
        if expected_message_id and message_id != expected_message_id:
            raise ValueError("desktop_turn_changed")
        if not message_id:
            return {"cancelled": False, "already_terminal": True}
        current = await self._conversations.message(
            message_id, tenant_id=tenant_id, user_id=user_id
        )
        if current is None:
            raise LookupError("assistant_message_not_found")
        if await reconcile_terminal(self._conversations, self._bindings, binding, message_id,
                                    current.get("execution_events") or [], tenant_id=tenant_id, user_id=user_id):
            return {"cancelled": False, "already_terminal": True}
        cursor = max((
            int(event.get("stream_seq_end") or event.get("stream_seq") or 0)
            for event in list(current.get("execution_events") or [])
        ), default=int(binding.get("last_event_cursor") or 0)) + 1
        event_id = f"desktop:{message_id}:cancelled"
        await self.project_events(
            tenant_id=tenant_id, user_id=user_id, device_id=device_id,
            kernel_session_id=kernel_session_id, message_id=message_id,
            events=[{
                "v": 3, "event_id": event_id, "id": event_id, "ts": int(time() * 1000),
                "type": "run.cancelled", "revision": max(1, cursor),
                "stream_seq": cursor, "stream_seq_end": cursor,
                "payload": {"reason": reason[:200]},
            }],
        )
        return {"cancelled": True, "already_terminal": False}

    async def artifact_binding(
        self, *, tenant_id: str, user_id: str, device_id: str, kernel_session_id: str,
    ) -> dict[str, Any]:
        # A predecessor may own files even after its successor became current.
        binding = await self._owned_binding(
            tenant_id=tenant_id, user_id=user_id, device_id=device_id, kernel_session_id=kernel_session_id,
        )
        await self._conversations.owned(str(binding["conversation_id"]), tenant_id=tenant_id, user_id=user_id)
        return {key: binding.get(key) for key in (
            "kernel_session_id", "preset_id", "profile_version", "source_workspace_id", "dsh_workspace_id", "worktree",
        )}

    async def binding_preset(
        self, *, tenant_id: str, user_id: str, device_id: str, kernel_session_id: str,
    ) -> str:
        binding = await self._owned_binding(
            tenant_id=tenant_id,
            user_id=user_id,
            device_id=device_id,
            kernel_session_id=kernel_session_id,
        )
        return str(binding.get("preset_id") or "code")

    async def _owned_binding(
        self, *, tenant_id: str, user_id: str, device_id: str, kernel_session_id: str,
    ) -> dict[str, Any]:
        binding = await self._bindings.by_kernel_session(
            kernel_session_id, tenant_id=tenant_id, user_id=user_id
        )
        if binding is None or str(binding.get("execution_location")) != "desktop":
            raise LookupError("desktop_code_session_not_found")
        if str(binding.get("device_id") or "") != device_id:
            raise ValueError("Code Session belongs to another desktop device")
        return binding

    @staticmethod
    def _merge_events(existing: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
        by_id = {str(event.get("event_id") or event.get("id") or ""): dict(event) for event in existing}
        # A synthetic end can originate on a restarted host with an empty journal.
        # Keep it after every durable event and any preceding events in this batch.
        cursor = max(map(event_cursor, existing), default=0)
        for event in incoming:
            event_id = str(event.get("event_id") or event.get("id") or "")
            if event_id:
                if event.get("type") in TERMINALS and int(event.get("stream_seq") or 0) <= cursor:
                    event = {**event, "stream_seq": cursor + 1, "stream_seq_end": cursor + 1}
                by_id[event_id] = dict(event)
                cursor = max(cursor, event_cursor(event))
        return sorted(by_id.values(), key=lambda event: (
            int(event.get("stream_seq") or 0), int(event.get("ts") or 0), str(event.get("event_id") or "")
        ))[-20_000:]

    @staticmethod
    def _final_content(events: list[dict[str, Any]]) -> str:
        completed = [
            str((event.get("payload") or {}).get("text") or "")
            for event in events
            if event.get("type") == "item.completed" and event.get("item_kind") == "final_answer"
        ]
        if completed:
            return completed[-1]
        return ""

    @staticmethod
    def _assert_same(binding: dict[str, Any], identity: DesktopSessionIdentity) -> None:
        expected = {
            "runtime_id": identity.runtime_id,
            "kernel_session_id": identity.kernel_session_id,
            "dsh_workspace_id": identity.dsh_workspace_id,
            "profile_version": identity.profile_version,
            "model_instance_id": identity.model_instance_id,
            "device_id": identity.device_id,
            "preset_id": identity.preset_id,
            "execution_location": "desktop",
            "source_workspace_id": identity.source_workspace_id,
            "git_branch": identity.git_branch or "",
            "source_ref": identity.source_ref or "",
            "base_commit": identity.base_commit or "",
            "detached_head": "True" if identity.detached_head else "False",
            "execution_mode": identity.execution_mode,
            "worktree": "True" if identity.worktree else "False",
        }
        bool_fields = {"worktree", "detached_head"}
        legacy_defaults = {
            "detached_head": False,
            "execution_mode": "worktree" if bool(binding.get("worktree")) else "local",
        }
        def normalized(key: str) -> str:
            value = binding.get(key, legacy_defaults.get(key))
            return str(value if key in bool_fields else value or "")
        if any(normalized(key) != value for key, value in expected.items()):
            raise ValueError("kernel Session is already bound with another immutable identity")
