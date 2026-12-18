"""Recoverable Runtime/Session coordination above the DSH gateway."""

from __future__ import annotations

import asyncio
from typing import Any

from app.dsh_runtime.bindings import KernelBindingRepository
from app.dsh_runtime.contracts import CreateRuntimeRequest, CreateSessionRequest, SessionSpec
from app.dsh_runtime.errors import DshRuntimeError
from app.dsh_runtime.events.repository import KernelEventRepository
from app.dsh_runtime.gateway import DshAgentKernelGateway
from app.dsh_runtime.presentation_profile import PresentationProfileProvisioner
from app.dsh_runtime.profile.attachment_transfer import SeedAttachmentTransfer
from app.dsh_runtime.profile.cold_history import staged_history
from app.dsh_runtime.profile.runtime_storage import MissingJournal


class RuntimeCoordinator:
    def __init__(
        self, gateway: DshAgentKernelGateway, bindings: KernelBindingRepository,
        attachment_transfer: SeedAttachmentTransfer | None = None,
        events: KernelEventRepository | None = None,
        presentation_profile: PresentationProfileProvisioner | None = None,
    ) -> None:
        self._gateway = gateway
        self._bindings = bindings
        self._attachment_transfer = attachment_transfer
        self._events = events
        self._presentation_profile = presentation_profile

    @staticmethod
    def isolation_key(tenant_id: str, profile_version: str) -> str:
        return f"tenant:{tenant_id}:profile:{profile_version}"

    async def ensure_runtime(self, *, tenant_id: str, profile_version: str):
        return await self._runtime(tenant_id=tenant_id, profile_version=profile_version)

    async def refresh_runtime_credentials(self, runtime_id: str) -> None:
        await self._gateway.refresh_runtime_credentials(runtime_id)

    async def create_binding(
        self,
        *,
        tenant_id: str,
        user_id: str,
        conversation_id: str,
        profile_version: str,
        model_instance_id: str,
        preset_id: str = "askai-enterprise",
        execution_location: str = "server",
        workspace_id: str | None = None,
        device_id: str | None = None,
        source_workspace_id: str | None = None,
        git_branch: str | None = None,
        source_ref: str | None = None,
        base_commit: str | None = None,
        detached_head: bool = False,
        execution_mode: str | None = None,
        worktree: bool = False,
        replaces_binding_id: str | None = None,
        seed_runtime_id: str | None = None,
        seed_session_id: str | None = None,
        side: bool = False,
        needs_history_reference: bool = False,
    ) -> dict[str, Any]:
        runtime = await self._runtime(tenant_id=tenant_id, profile_version=profile_version)
        session = await self._gateway.create_session(
            CreateSessionRequest(
                runtime_id=runtime.runtime_id,
                session_spec=SessionSpec(
                    conversation_id=conversation_id,
                    tenant_id=tenant_id,
                    user_id=user_id,
                    profile_version=profile_version,
                    preset_id=preset_id,
                    execution_location=execution_location,
                    workspace_id=workspace_id,
                    seed_runtime_id=seed_runtime_id,
                    seed_session_id=seed_session_id,
                    side=side, recover_side=side and needs_history_reference,
                ),
            )
        )
        try:
            return await self._bindings.create(
                tenant_id=tenant_id,
                user_id=user_id,
                conversation_id=conversation_id,
                kernel_session_id=session.session_id,
                runtime_id=runtime.runtime_id,
                profile_version=profile_version,
                model_instance_id=model_instance_id,
                kernel_version=runtime.kernel_version,
                preset_id=preset_id,
                execution_location=execution_location,
                dsh_workspace_id=workspace_id,
                device_id=device_id,
                source_workspace_id=source_workspace_id,
                git_branch=git_branch,
                source_ref=source_ref,
                base_commit=base_commit,
                detached_head=detached_head,
                execution_mode=execution_mode,
                worktree=worktree,
                replaces_binding_id=replaces_binding_id,
                **({"needs_history_reference": True} if needs_history_reference else {}),
            )
        except Exception:
            await self._gateway.dispose_session(session.session_id)
            raise

    async def rotate_binding(
        self,
        binding: dict[str, Any],
        *,
        profile_version: str,
        model_instance_id: str,
    ) -> dict[str, Any]:
        """Create a successor Session seeded from the completed predecessor.

        The successor carries the SPEAKER's identity, not the predecessor's
        (session-sharing plan todo 13, R1=A): ``prepare_turn`` injects
        ``speaker_user_id``/``speaker_preset_id`` into the binding dict it
        hands the profile synchronizer and they flow through ``restore`` into
        this rotation — the synchronizer itself takes no speaker/preset
        argument. Without them (direct calls) the predecessor's values are
        kept. ``execution_location`` is always preserved.
        """
        if self._attachment_transfer is not None:
            source = self.isolation_key(str(binding["tenant_id"]), str(binding["profile_version"]))
            session_id = str(binding["kernel_session_id"])
            try:
                await asyncio.to_thread(
                    self._attachment_transfer.transfer,
                    source_key=source,
                    target_key=self.isolation_key(str(binding["tenant_id"]), profile_version),
                    session_id=session_id,
                    host_target=binding.get("target_placement") == "enterprise-host",
                )
            except MissingJournal:
                return await self.replace_missing_binding(
                    binding, profile_version=profile_version, model_instance_id=model_instance_id,
                )
            async with staged_history(self._attachment_transfer.storage, source, session_id) as reference:
                return await self._replace_binding(
                    {**binding, "runtime_id": reference}, profile_version=profile_version,
                    model_instance_id=model_instance_id, seed=True,
                )
        return await self._replace_binding(
            binding,
            profile_version=profile_version,
            model_instance_id=model_instance_id,
            seed=True,
        )

    async def replace_missing_binding(
        self,
        binding: dict[str, Any],
        *,
        profile_version: str,
        model_instance_id: str,
    ) -> dict[str, Any]:
        """Replace a lost host session without trying to seed from it."""
        return await self._replace_binding(
            binding,
            profile_version=profile_version,
            model_instance_id=model_instance_id,
            seed=False,
        )

    async def _replace_binding(
        self,
        binding: dict[str, Any],
        *,
        profile_version: str,
        model_instance_id: str,
        seed: bool,
    ) -> dict[str, Any]:
        return await self.create_binding(
            tenant_id=str(binding["tenant_id"]),
            user_id=str(binding.get("speaker_user_id") or "") or str(binding["user_id"]),
            conversation_id=str(binding["conversation_id"]),
            profile_version=profile_version,
            model_instance_id=model_instance_id,
            preset_id=str(binding.get("speaker_preset_id") or "") or str(binding.get("preset_id") or "askai-enterprise"),
            execution_location=str(binding.get("execution_location") or "server"),
            workspace_id=str(binding.get("dsh_workspace_id") or "") or None,
            device_id=str(binding.get("device_id") or "") or None,
            source_workspace_id=str(binding.get("source_workspace_id") or "") or None,
            git_branch=str(binding.get("git_branch") or "") or None,
            source_ref=str(binding.get("source_ref") or "") or None,
            base_commit=str(binding.get("base_commit") or "") or None,
            detached_head=bool(binding.get("detached_head")),
            execution_mode=str(binding.get("execution_mode") or "") or None,
            worktree=bool(binding.get("worktree")),
            replaces_binding_id=str(binding["binding_id"]),
            needs_history_reference=not seed or bool(binding.get("needs_history_reference")),
            seed_runtime_id=str(binding["runtime_id"]) if seed else None,
            seed_session_id=str(binding["kernel_session_id"]) if seed else None,
        )

    async def dispose_restored_session(self, binding: dict[str, Any]) -> bool:
        """Best-effort cleanup after a successor has durably copied the seed."""
        try:
            await self._gateway.dispose_session(str(binding["kernel_session_id"]))
        except DshRuntimeError:
            return False
        return True

    async def missing_side_journal(self, binding: dict[str, Any]) -> bool:
        from app.core.config import get_settings

        if not get_settings().DSH_RUNTIME_STORAGE_ROOT or self._attachment_transfer is None:
            return False
        storage = self._attachment_transfer.storage
        if not storage.primary_root.is_dir() or storage.workspace_root is not None:
            return False
        key = self.isolation_key(binding["tenant_id"], binding["profile_version"])
        try:
            await asyncio.to_thread(storage.predecessor, key, binding["kernel_session_id"])
        except MissingJournal:
            return True
        return False

    async def restore(self, binding: dict[str, Any]) -> dict[str, Any]:
        tenant_id = str(binding["tenant_id"])
        profile_version = str(binding["profile_version"])
        runtime = await self._runtime(tenant_id=tenant_id, profile_version=profile_version)
        session_id = str(binding["kernel_session_id"])
        cursor_floor = int(binding.get("event_cursor") or 0)
        if self._events is not None:
            cursor_floor = max(cursor_floor, await self._events.latest_native_cursor(session_id))
        self._gateway.attach_session(
            runtime_id=runtime.runtime_id,
            session_id=session_id,
            conversation_id=str(binding["conversation_id"]),
            profile_version=profile_version,
            model_instance_id=str(binding["model_instance_id"]),
            preset_id=str(binding.get("preset_id") or "askai-enterprise"),
            workspace_id=str(binding.get("dsh_workspace_id") or "") or None,
            cursor_floor=cursor_floor,
        )
        await self._gateway.resume_session(session_id)
        if str(binding.get("runtime_id")) != runtime.runtime_id:
            await self._bindings.update_runtime(str(binding["binding_id"]), runtime_id=runtime.runtime_id)
            binding = {**binding, "runtime_id": runtime.runtime_id}
        return binding

    async def _runtime(self, *, tenant_id: str, profile_version: str):
        isolation_key = self.isolation_key(tenant_id, profile_version)
        if self._presentation_profile is not None:
            self._presentation_profile.ensure(isolation_key)
        runtime = await self._gateway.discover_runtime(
            tenant_id=tenant_id,
            profile_version=profile_version,
            isolation_key=isolation_key,
        )
        if runtime is not None:
            return runtime
        try:
            return await self._gateway.create_runtime(
                CreateRuntimeRequest(
                    tenant_id=tenant_id,
                    profile_version=profile_version,
                    isolation_key=isolation_key,
                )
            )
        except DshRuntimeError:
            concurrent = await self._gateway.discover_runtime(
                tenant_id=tenant_id,
                profile_version=profile_version,
                isolation_key=isolation_key,
            )
            if concurrent is not None:
                return concurrent
            raise
