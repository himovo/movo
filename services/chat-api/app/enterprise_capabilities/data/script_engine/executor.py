from __future__ import annotations

import asyncio
import json
import os
import re
import resource
import shutil
import time
from threading import Event
from pathlib import Path
from uuid import uuid4
from typing import Any, AsyncIterator, Dict, Iterable, List, Tuple

from app.enterprise_capabilities.runtime.execution_contracts import CapabilityTask
from app.enterprise_capabilities.data.script_engine.base import BaseExecutor
from app.enterprise_capabilities.runtime.execution_contracts import CapabilityInputs
from app.infrastructure.request_context import get_request_context
from app.enterprise_capabilities.data.script_engine.message_ops import last_user_text_from_dict_messages
from app.utils.oss_uploader import AliyunOSSUploader
from app.enterprise_capabilities.data.script_engine.error_summary import execution_error_summary
from app.enterprise_capabilities.data.script_engine.artifact_export import export_script_artifacts
from app.enterprise_capabilities.data.script_engine.personal_outputs import save_outputs
from app.execution_isolation.environment_prepare import reserve_clean_task
from app.execution_isolation.script_backend import child_path, container_backend_enabled, run_script_job, script_workspace
from app.execution_isolation.skill_bundle import SkillBundle, cache_skill_bundle, stage_skill_bundle
from app.execution_isolation.runner_source import runner_source
from app.execution_isolation.environment_receipt import environment_receipt
from app.execution_isolation.call_audit import record_call
from app.infrastructure.observability.spans import log_span


class ScriptPluginExecutor(BaseExecutor):
    _CAPABILITY = "file.run_script_plugin"
    _MAX_PLUGIN_BYTES = 256 * 1024
    _MAX_STDOUT_BYTES = 2 * 1024 * 1024
    _TIMEOUT_SECONDS = 60

    def can_handle(self, node: CapabilityTask) -> bool:
        capability_id = str((node.meta or {}).get("capability_id") or "").strip().lower()
        return capability_id == self._CAPABILITY

    async def execute(
        self,
        *,
        runtime: Any,
        task_id: str,
        run_id: str,
        node: CapabilityTask,
        inputs: CapabilityInputs,
        skills: Dict[str, Any],
    ) -> AsyncIterator[Tuple[Dict[str, Any], Dict[str, Any]]]:
        yield {"type": "skill_step_started", "content": f"Run script plugin for {node.node_id}"}, {}
        cancelled = Event()
        try:
            artifacts = await asyncio.to_thread(
                self._run_plugin, cancelled=cancelled,
                node=node,
                inputs=inputs,
                task_id=task_id,
                run_id=run_id,
                requested_environment=skills.get("_requested_environment"),
                skill_bundle=skills.get("_movo_selected_skill_bundle"),
                execution_permit=str(skills.get("_movo_execution_permit") or ""),
            )
        except asyncio.CancelledError:
            cancelled.set()
            raise
        except Exception as exc:
            error = execution_error_summary(exc)
            yield {
                "type": "runtime_status",
                "content": {
                    "node_id": node.node_id,
                    "state": "script_plugin_failed",
                    "error": error,
                },
            }, {}
            yield {
                "type": "subagent_done",
                "content": {
                    "subagent_id": "",
                    "node_id": node.node_id,
                    "status": "failed_plugin",
                    "error": error,
                },
            }, {}
            return

        documents = list(artifacts.get("documents") or [])
        images = list(artifacts.get("images") or [])
        yield {
            "type": "runtime_status",
            "content": {
                "node_id": node.node_id,
                "state": "script_plugin_completed",
                "document_count": len(documents),
                "image_count": len(images),
            },
        }, {}
        yield {
            "type": "subagent_done",
            "content": {
                "subagent_id": "",
                "node_id": node.node_id,
                "status": "succeeded",
            },
        }, artifacts

    def _run_plugin(self, **kwargs) -> Dict[str, Any]:
        with log_span("script.total"):
            return self._run_plugin_impl(**kwargs)

    def _run_plugin_impl(self, *, node: CapabilityTask, inputs: CapabilityInputs, task_id: str, run_id: str,
                    requested_environment: str | None = None,
                    skill_bundle: SkillBundle | None = None, execution_permit: str = "", cancelled: Event | None = None) -> Dict[str, Any]:
        semantic_config = (node.meta or {}).get("semantic_config")
        config = dict(semantic_config or {}) if isinstance(semantic_config, dict) else {}
        plugin_code = str(
            config.get("pluginCode")
            or config.get("scriptCode")
            or config.get("code")
            or config.get("python")
            or ""
        )
        if not plugin_code.strip():
            raise ValueError("script_plugin node requires businessConfig.pluginCode")
        if len(plugin_code.encode("utf-8")) > self._MAX_PLUGIN_BYTES:
            raise ValueError("script plugin code is too large")

        user_id = str((inputs.output_spec or {}).get("user_id") or (inputs.output_spec or {}).get("userId") or "").strip()
        if not user_id:
            user_id = str(get_request_context().get("user_id") or "anonymous")

        task_scope = task_id if container_backend_enabled() and task_id else ""
        with script_workspace(task_scope, digest=skill_bundle.digest if skill_bundle else "") as work_dir:
            call_id = uuid4().hex if task_scope else ""
            call_dir = work_dir / "calls" / call_id if task_scope else work_dir
            call_dir.mkdir(parents=True, exist_ok=True)
            if task_scope:
                call_dir.chmod(0o777)
            skill_digest = ""
            if skill_bundle and container_backend_enabled():
                skill_digest = cache_skill_bundle(skill_bundle, work_dir.parent.parent if task_scope else work_dir.parent)
                skill_dir = Path("/job/skills") / skill_bundle.root_prefix
            else:
                skill_dir = stage_skill_bundle(skill_bundle, work_dir) if skill_bundle else None
            if task_scope and (work_dir.parent / "personal-space-key").is_file():
                reserve_clean_task(work_dir.parent, skill_digest)
            input_dir = call_dir / "inputs" if task_scope else work_dir / "inputs"
            output_dir = call_dir / "out" if task_scope else work_dir / "out"
            input_dir.mkdir(parents=True, exist_ok=True)
            output_dir.mkdir(parents=True, exist_ok=True)
            if container_backend_enabled():
                input_dir.chmod(0o777)
                output_dir.chmod(0o777)

            with log_span("script.input_preparation"):
                files = self._materialize_input_files(input_dir=input_dir, node=node, inputs=inputs)
            if container_backend_enabled():
                files = [
                    {**item, "local_path": child_path(Path(item["local_path"]), work_dir)}
                    for item in files
                ]
            plugin_path = call_dir / "plugin.py"
            runner_path = call_dir / "runner.py"
            stdin_path = call_dir / "stdin.json"
            plugin_path.write_text(plugin_code, encoding="utf-8")
            runner_path.write_text(self._runner_source(), encoding="utf-8")

            payload = {
                "inputs": {
                    "files": files,
                    "artifacts": dict((inputs.output_spec or {}).get("graph_artifacts") or {}),
                    "predecessor_artifacts": self._predecessor_artifacts(node=node, inputs=inputs),
                    "input_artifacts": self._flatten_predecessors(node=node, inputs=inputs),
                    "selected": self._build_selected_inputs(files=files, node=node, inputs=inputs, config=config),
                    "messages": inputs.raw_messages or [],
                    "user_text": last_user_text_from_dict_messages(inputs.raw_messages or inputs.messages or []),
                    "output_spec": inputs.output_spec or {},
                },
                "context": {
                    "task_id": task_id,
                    "run_id": run_id,
                    "node_id": node.node_id,
                    "node_goal": getattr(node, "goal", "") or "",
                    "config": config,
                    "work_dir": "/job/home/work" if task_scope else child_path(work_dir, work_dir),
                    "home_dir": "/job/home" if task_scope else "",
                    "conversation_dir": (
                        f"/job/home/conversations/{(inputs.output_spec or {}).get('personal_conversation_key')}"
                        if task_scope and (inputs.output_spec or {}).get("personal_conversation_key") else ""
                    ),
                    "input_dir": child_path(input_dir, work_dir),
                    "output_dir": child_path(output_dir, work_dir),
                    "skill_dir": str(skill_dir) if skill_digest else (
                        child_path(skill_dir, work_dir) if skill_dir else ""
                    ),
                    "allow_network": container_backend_enabled(),
                },
            }
            stdin_path.write_text(json.dumps(payload, ensure_ascii=False, default=str), encoding="utf-8")

            started_ns = time.time_ns()
            started = time.monotonic()
            try:
                with log_span("script.sandbox_dispatch"):
                    completed = run_script_job(
                        work_dir=work_dir, runner_path=runner_path, plugin_path=plugin_path,
                        stdin_path=stdin_path, env=self._safe_env(),
                        timeout_seconds=self._TIMEOUT_SECONDS,
                        limit_child_process=self._limit_child_process,
                        skill_digest=skill_digest,
                        task_id=task_scope, call_id=call_id,
                        execution_permit=execution_permit, cancelled=cancelled,
                    )
            except Exception as exc:
                if task_scope:
                    record_call(call_dir, action_id=run_id, skill_digest=skill_digest,
                                duration_ms=int((time.monotonic() - started) * 1000),
                                status="failed", error=str(exc), started_ns=started_ns)
                raise
            duration_ms = int((time.monotonic() - started) * 1000)
            receipt = None
            stdout = (completed.stdout or "")[: self._MAX_STDOUT_BYTES]
            stderr = (completed.stderr or "")[:8000]
            image_ref = str(getattr(completed, "image_ref", ""))
            try:
                receipt = environment_receipt(completed, skill_digest, requested_environment)
                if completed.returncode != 0:
                    raise RuntimeError(f"script plugin exited with code {completed.returncode}: {stderr or stdout}")
                result = self._parse_stdout(stdout)
                conversation_key = str((inputs.output_spec or {}).get("personal_conversation_key") or "")
                if task_scope and conversation_key:
                    personal_key = (work_dir.parent / "personal-space-key").read_text(encoding="ascii")
                    with log_span("script.personal_output_save"):
                        save_outputs(
                            output_dir,
                            work_dir.parent.parent / "personal" / personal_key / "conversations" / conversation_key,
                            call_id,
                        )
                with log_span("script.artifact_export"):
                    artifacts = self._build_artifacts(
                        result=result,
                        output_dir=output_dir,
                        user_id=user_id,
                        duration_ms=duration_ms,
                        stderr=stderr,
                        sandbox_output_dir=Path(child_path(output_dir, work_dir)) if container_backend_enabled() else None,
                    )
            except Exception as exc:
                if task_scope:
                    record_call(call_dir, action_id=run_id, skill_digest=skill_digest,
                                duration_ms=duration_ms, status="failed", stdout=stdout,
                                stderr=stderr, error=str(exc), started_ns=started_ns,
                                image_ref=image_ref, environment=receipt)
                raise
            if task_scope:
                record_call(call_dir, action_id=run_id, skill_digest=skill_digest,
                            duration_ms=duration_ms, status="succeeded", stdout=stdout,
                            stderr=stderr, started_ns=started_ns, image_ref=image_ref, environment=receipt)
            if receipt:
                artifacts["execution_environment"] = receipt
            return artifacts

    def _materialize_input_files(self, *, input_dir: Path, node: CapabilityTask, inputs: CapabilityInputs) -> List[Dict[str, Any]]:
        uploader = AliyunOSSUploader()
        candidates = self._collect_file_candidates(node=node, inputs=inputs)
        files: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for idx, item in enumerate(candidates[:80]):
            if not isinstance(item, dict):
                continue
            object_path = str(item.get("object_path") or "").strip()
            local_path = str(item.get("local_path") or item.get("path") or "").strip()
            marker = object_path or local_path or str(item.get("url") or item.get("signed_url") or "")
            if not marker or marker in seen:
                continue
            seen.add(marker)
            filename = str(item.get("filename") or Path(object_path or local_path or f"input_{idx}").name).strip()
            if not filename:
                filename = f"input_{idx}"
            target = input_dir / self._safe_filename(filename, fallback=f"input_{idx}")
            try:
                if object_path:
                    target.write_bytes(uploader.read_bytes(object_path))
                elif local_path and Path(local_path).exists():
                    shutil.copyfile(local_path, target)
                else:
                    continue
            except Exception:
                continue
            files.append(
                {
                    **{k: v for k, v in item.items() if k not in {"local_path", "path"}},
                    "filename": filename,
                    "local_path": str(target),
                    "size": target.stat().st_size,
                }
            )
        return files

    def _collect_file_candidates(self, *, node: CapabilityTask, inputs: CapabilityInputs) -> List[Dict[str, Any]]:
        roots: List[Any] = []
        output_spec = inputs.output_spec if isinstance(inputs.output_spec, dict) else {}
        roots.append(output_spec)
        roots.append(output_spec.get("multimodal") if isinstance(output_spec.get("multimodal"), dict) else {})
        roots.append(output_spec.get("documents") if isinstance(output_spec.get("documents"), dict) else {})
        roots.append(self._predecessor_artifacts(node=node, inputs=inputs))
        roots.append(self._flatten_predecessors(node=node, inputs=inputs))
        out: List[Dict[str, Any]] = []
        for root in roots:
            out.extend(self._walk_file_dicts(root))
        return out

    def _walk_file_dicts(self, value: Any, *, depth: int = 0) -> List[Dict[str, Any]]:
        if depth > 8:
            return []
        if isinstance(value, dict):
            if any(str(value.get(k) or "").strip() for k in ("object_path", "local_path", "path")) and (
                value.get("filename") or value.get("object_path") or value.get("local_path") or value.get("path")
            ):
                return [dict(value)]
            out: List[Dict[str, Any]] = []
            for nested in value.values():
                out.extend(self._walk_file_dicts(nested, depth=depth + 1))
            return out
        if isinstance(value, list):
            out: List[Dict[str, Any]] = []
            for item in value[:300]:
                out.extend(self._walk_file_dicts(item, depth=depth + 1))
            return out
        return []

    @staticmethod
    def _predecessor_artifacts(*, node: CapabilityTask, inputs: CapabilityInputs) -> Dict[str, Any]:
        graph_artifacts = dict((inputs.output_spec or {}).get("graph_artifacts") or {})
        return {
            dep_id: graph_artifacts.get(dep_id)
            for dep_id in list(node.depends_on or [])
            if isinstance(graph_artifacts.get(dep_id), dict)
        }

    def _flatten_predecessors(self, *, node: CapabilityTask, inputs: CapabilityInputs) -> Dict[str, Any]:
        flattened: Dict[str, Any] = {}
        for artifact in self._predecessor_artifacts(node=node, inputs=inputs).values():
            if not isinstance(artifact, dict):
                continue
            for key, value in artifact.items():
                if not str(key).startswith("_"):
                    flattened.setdefault(str(key), value)
        return flattened

    def _build_selected_inputs(
        self,
        *,
        files: List[Dict[str, Any]],
        node: CapabilityTask,
        inputs: CapabilityInputs,
        config: Dict[str, Any],
    ) -> Dict[str, Any]:
        raw_types = config.get("selectedInputTypes") or config.get("inputTypes") or [
            "files",
            "documents",
            "images",
            "urls",
            "texts",
            "tables",
            "data",
        ]
        selected_types = {str(item).strip() for item in raw_types if str(item).strip()} if isinstance(raw_types, list) else {"files"}
        roots = self._selected_roots(node=node, inputs=inputs, source=str(config.get("selectedInputSource") or config.get("inputSource") or "all"))
        selected_files = self._filter_files_by_roots(files, roots) if "files" in selected_types else []
        selected = {
            "files": selected_files,
            "documents": self._collect_documents(roots) if "documents" in selected_types else [],
            "images": self._collect_typed_files(roots, kind="images") if "images" in selected_types else [],
            "urls": self._collect_urls(roots) if "urls" in selected_types else [],
            "texts": self._collect_texts(roots) if "texts" in selected_types else [],
            "tables": self._collect_tables(roots) if "tables" in selected_types else [],
            "data": self._collect_data(roots) if "data" in selected_types else {},
        }
        selected["summary"] = {
            "files": len(selected["files"]),
            "documents": len(selected["documents"]),
            "images": len(selected["images"]),
            "urls": len(selected["urls"]),
            "texts": len(selected["texts"]),
            "tables": len(selected["tables"]),
            "data_keys": list(selected["data"].keys())[:50] if isinstance(selected["data"], dict) else [],
        }
        return selected

    def _filter_files_by_roots(self, files: List[Dict[str, Any]], roots: List[Any]) -> List[Dict[str, Any]]:
        root_candidates: List[Dict[str, Any]] = []
        for root in roots:
            root_candidates.extend(self._walk_file_dicts(root))
        if not root_candidates:
            return list(files)
        markers: set[str] = set()
        for item in root_candidates:
            for key in ("object_path", "filename", "url", "signed_url"):
                value = str(item.get(key) or "").strip()
                if value:
                    markers.add(value)
                    markers.add(Path(value.replace("\\", "/")).name)
        filtered: List[Dict[str, Any]] = []
        for item in files:
            values = {
                str(item.get("object_path") or "").strip(),
                str(item.get("filename") or "").strip(),
                str(item.get("url") or "").strip(),
                str(item.get("signed_url") or "").strip(),
            }
            values.update(Path(value.replace("\\", "/")).name for value in list(values) if value)
            if any(value and value in markers for value in values):
                filtered.append(item)
        return filtered

    def _selected_roots(self, *, node: CapabilityTask, inputs: CapabilityInputs, source: str) -> List[Any]:
        output_spec = inputs.output_spec if isinstance(inputs.output_spec, dict) else {}
        predecessor = self._predecessor_artifacts(node=node, inputs=inputs)
        flattened = self._flatten_predecessors(node=node, inputs=inputs)
        roots: List[Any] = []
        token = source.strip().lower()
        if token in {"uploads", "uploaded", "files"}:
            roots.extend([output_spec.get("multimodal") if isinstance(output_spec.get("multimodal"), dict) else {}, output_spec.get("documents") if isinstance(output_spec.get("documents"), dict) else {}])
        elif token in {"predecessors", "upstream"}:
            roots.extend([predecessor, flattened])
        else:
            roots.extend([output_spec, output_spec.get("multimodal") if isinstance(output_spec.get("multimodal"), dict) else {}, output_spec.get("documents") if isinstance(output_spec.get("documents"), dict) else {}, predecessor, flattened])
        return roots

    def _collect_documents(self, roots: List[Any]) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for item in self._walk_dicts(roots):
            keys = set(item.keys())
            if keys & {"markdown", "text", "content", "filename", "object_path"}:
                filename = str(item.get("filename") or item.get("title") or item.get("name") or "").strip()
                content_type = str(item.get("content_type") or item.get("mime_type") or "").lower()
                if filename.lower().endswith((".doc", ".docx", ".pdf", ".txt", ".md")) or "document" in content_type or item.get("markdown") or item.get("text"):
                    marker = str(item.get("object_path") or item.get("url") or item.get("signed_url") or filename or item.get("markdown") or item.get("text") or "")[:500]
                    if marker in seen:
                        continue
                    seen.add(marker)
                    out.append({
                        "filename": filename,
                        "title": str(item.get("title") or filename),
                        "markdown": str(item.get("markdown") or "")[:200000],
                        "text": str(item.get("text") or item.get("content") or "")[:200000],
                        "object_path": item.get("object_path"),
                        "url": item.get("url") or item.get("signed_url"),
                    })
        return out[:80]

    def _collect_typed_files(self, roots: List[Any], *, kind: str) -> List[Dict[str, Any]]:
        image_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff"}
        out: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for item in self._walk_dicts(roots):
            filename = str(item.get("filename") or item.get("name") or item.get("title") or item.get("object_path") or item.get("url") or "").strip()
            content_type = str(item.get("content_type") or item.get("mime_type") or "").lower()
            item_type = str(item.get("type") or item.get("kind") or "").lower()
            suffix = Path(filename).suffix.lower()
            if kind == "images" and (content_type.startswith("image/") or item_type in {"image", "img", "picture"} or suffix in image_exts):
                marker = str(item.get("object_path") or item.get("url") or item.get("signed_url") or filename)
                if marker in seen:
                    continue
                seen.add(marker)
                out.append(dict(item))
        return out[:200]

    def _collect_urls(self, roots: List[Any]) -> List[str]:
        urls: List[str] = []
        seen: set[str] = set()
        for value in self._walk_values(roots):
            candidates: List[str] = []
            if isinstance(value, str):
                candidates.extend(re.findall(r"https?://[^\s<>\]\)\"']+", value))
            elif isinstance(value, dict):
                for key in ("url", "signed_url", "source_url", "href"):
                    raw = str(value.get(key) or "")
                    if raw.startswith(("http://", "https://")):
                        candidates.append(raw)
            for url in candidates:
                if url not in seen:
                    seen.add(url)
                    urls.append(url)
        return urls[:500]

    def _collect_texts(self, roots: List[Any]) -> List[str]:
        out: List[str] = []
        seen: set[str] = set()
        for item in self._walk_dicts(roots):
            for key in ("markdown", "text", "content", "summary"):
                raw = item.get(key)
                if isinstance(raw, str) and raw.strip():
                    marker = raw[:500]
                    if marker in seen:
                        continue
                    seen.add(marker)
                    out.append(raw[:200000])
        return out[:80]

    def _collect_tables(self, roots: List[Any]) -> List[Any]:
        out: List[Any] = []
        for item in self._walk_dicts(roots):
            for key in ("tables", "table", "rows", "sheets"):
                value = item.get(key)
                if isinstance(value, (list, dict)) and value:
                    out.append(value)
        return out[:80]

    def _collect_data(self, roots: List[Any]) -> Dict[str, Any]:
        data: Dict[str, Any] = {}
        for idx, root in enumerate(roots):
            if isinstance(root, dict):
                for key, value in root.items():
                    if str(key).startswith("_"):
                        continue
                    if key not in data and not self._looks_like_large_text_or_file(value):
                        data[str(key)] = value
            elif isinstance(root, list):
                data.setdefault(f"items_{idx}", root[:50])
        return data

    def _looks_like_large_text_or_file(self, value: Any) -> bool:
        if isinstance(value, str):
            return len(value) > 20000
        if isinstance(value, dict):
            return any(k in value for k in ("local_path", "path", "object_path", "markdown"))
        return False

    def _walk_dicts(self, value: Any, *, depth: int = 0) -> List[Dict[str, Any]]:
        if depth > 8:
            return []
        if isinstance(value, dict):
            out = [value]
            for nested in value.values():
                out.extend(self._walk_dicts(nested, depth=depth + 1))
            return out
        if isinstance(value, list):
            out: List[Dict[str, Any]] = []
            for item in value[:300]:
                out.extend(self._walk_dicts(item, depth=depth + 1))
            return out
        return []

    def _walk_values(self, value: Any, *, depth: int = 0) -> List[Any]:
        if depth > 8:
            return []
        out = [value]
        if isinstance(value, dict):
            for nested in value.values():
                out.extend(self._walk_values(nested, depth=depth + 1))
        elif isinstance(value, list):
            for item in value[:300]:
                out.extend(self._walk_values(item, depth=depth + 1))
        return out

    def _build_artifacts(
        self,
        *,
        result: Dict[str, Any],
        output_dir: Path,
        user_id: str,
        duration_ms: int,
        stderr: str,
        sandbox_output_dir: Path | None = None,
    ) -> Dict[str, Any]:
        raw_artifacts = result.get("artifacts") if isinstance(result.get("artifacts"), list) else []
        if not raw_artifacts and isinstance(result.get("files"), list):
            raw_artifacts = result.get("files") or []
        if not raw_artifacts:
            raw_artifacts = [
                {"path": path.relative_to(output_dir).as_posix(), "filename": path.name}
                for path in sorted(output_dir.rglob("*"))
                if path.is_file() and not path.is_symlink() and "__pycache__" not in path.parts
            ]
        exported = export_script_artifacts(
            raw_artifacts=raw_artifacts,
            output_dir=output_dir,
            user_id=user_id,
            sandbox_output_dir=sandbox_output_dir,
        )
        documents = exported["documents"]
        images = exported["images"]

        logs = result.get("logs") if isinstance(result.get("logs"), list) else []
        plugin_result = {
            "data": result.get("data") if isinstance(result, dict) else {},
            "logs": [str(item)[:1000] for item in logs[:50]],
            "duration_ms": duration_ms,
            "stderr": stderr[:2000],
        }
        artifacts: Dict[str, Any] = {
            "plugin_result": plugin_result,
            "documents": documents,
            "images": images,
            "exported_file": {"documents": documents, "images": images} if documents or images else {},
        }
        return artifacts

    @staticmethod
    def _parse_stdout(stdout: str) -> Dict[str, Any]:
        text = str(stdout or "").strip()
        if not text:
            return {}
        last_line = text.splitlines()[-1].strip()
        try:
            parsed = json.loads(last_line)
        except Exception as exc:
            raise ValueError("script plugin must print one JSON object") from exc
        if not isinstance(parsed, dict):
            raise ValueError("script plugin JSON output must be an object")
        return parsed

    @staticmethod
    def _safe_filename(value: str, *, fallback: str) -> str:
        token = Path(str(value or "").replace("\\", "/")).name.strip()
        token = "".join(ch if ch.isalnum() or ch in "._- ()[]{}" else "_" for ch in token)
        return token[:180] or fallback

    @staticmethod
    def _safe_env() -> Dict[str, str]:
        allowed = {
            "PATH": os.environ.get("PATH", ""),
            "LANG": os.environ.get("LANG", "C.UTF-8"),
            "LC_ALL": os.environ.get("LC_ALL", "C.UTF-8"),
            "PYTHONIOENCODING": "utf-8",
            "PYTHONNOUSERSITE": "1",
        }
        return {k: v for k, v in allowed.items() if v}

    @staticmethod
    def _limit_child_process() -> None:
        limits = [
            (resource.RLIMIT_CPU, (60, 65)),
            (resource.RLIMIT_AS, (1024 * 1024 * 1024, 1024 * 1024 * 1024)),
            (resource.RLIMIT_FSIZE, (256 * 1024 * 1024, 256 * 1024 * 1024)),
        ]
        for limit, value in limits:
            try:
                resource.setrlimit(limit, value)
            except Exception:
                continue

    @staticmethod
    def _runner_source() -> str:
        return runner_source(container_isolated=container_backend_enabled())
