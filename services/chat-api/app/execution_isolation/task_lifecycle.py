"""Durable terminal intents on the shared volume, outside the script mount."""
import asyncio
import json
import logging
import os
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile

from . import task_audit
from .personal_space import personal_space_key
from .script_backend import container_backend_enabled, task_workspace

LOG = logging.getLogger(__name__)
INTENT = ".terminal.json"
RELEASED = ".compute-released"
TERMINAL = {"completed", "failed", "cancelled"}
_workers = set()
# Each archive can contain hundreds of MiB. Do not fan out compression and
# storage requests when many tasks finish together.
_archive_slot = asyncio.Semaphore(1)


def _record(data):
    root = task_workspace(data["message_id"])
    if not (root / "work").is_dir():
        return False
    owner = root / "personal-space-key"
    if owner.exists() and owner.read_text("ascii") != personal_space_key(data["tenant_id"], data["user_id"]):
        raise ValueError("Sandbox ownership mismatch")
    path = root / INTENT
    with NamedTemporaryFile(dir=root, mode="w", delete=False) as tmp:
        try:
            json.dump(data, tmp)
            tmp.flush()
            os.fsync(tmp.fileno())
            try:
                os.link(tmp.name, path)
            except FileExistsError:
                previous = json.loads(path.read_text())
                if any(previous[k] != data[k] for k in data if k != "status"):
                    raise ValueError("Sandbox terminal identity mismatch")
        finally:
            Path(tmp.name).unlink(missing_ok=True)
    return True


async def register_terminal(*, message_id, tenant_id, user_id, conversation_id, status):
    if not container_backend_enabled() or status not in TERMINAL:
        return False
    data = dict(message_id=message_id, tenant_id=tenant_id, user_id=user_id,
                conversation_id=conversation_id, status=status)
    try:
        return await asyncio.to_thread(_record, data)
    except FileNotFoundError:
        if not task_workspace(message_id).exists():
            return False
        raise


@contextmanager
def workspace_lock(root, *, writer):
    # Both services use a Linux volume. Shared locks cover staging and output
    # collection too, including work still running after async cancellation.
    import fcntl
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, (fcntl.LOCK_SH if writer else fcntl.LOCK_EX) | fcntl.LOCK_NB)
        if writer and ((root / INTENT).exists() or (root / "finalizing").exists()):
            raise RuntimeError("The script task is already finalizing")
        yield
    finally:
        os.close(fd)


async def drain_terminal(root):
    try:
        with workspace_lock(root, writer=False):
            data = json.loads((root / INTENT).read_text())
            mid = data["message_id"]
            if task_workspace(mid) != root or data["status"] not in TERMINAL:
                raise ValueError("Invalid terminal task identity")
            # The task files live on a volume. Release compute even if the
            # archive upload later fails. Only delete files after indexing.
            released = root / RELEASED
            if not released.exists():
                await asyncio.to_thread(task_audit._manager_action, mid, freeze=True)
                await asyncio.to_thread(task_audit._manager_action, mid, freeze=False)
                released.touch()
            async with _archive_slot:
                if await task_audit.finalize_task_audit(**data, released=True):
                    return await task_audit.cleanup_task_audit(
                        message_id=mid, audit_id=f"{data['tenant_id']}:{mid}", released=True)
    except (FileNotFoundError, BlockingIOError):
        if (root / INTENT).exists():
            LOG.warning("Sandbox terminal work deferred: %s", root.name)
    except Exception:
        LOG.exception("Sandbox archive pending: %s", root.name)
    return False


def schedule_terminal(message_id):
    schedule_workspace(task_workspace(message_id))


def schedule_workspace(root):
    worker = asyncio.create_task(drain_terminal(root))
    _workers.add(worker)
    worker.add_done_callback(_workers.discard)
