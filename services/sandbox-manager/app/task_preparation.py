"""Overlap preparation with input staging, after the caller has selected a task."""
import logging
import re
import time
from contextlib import contextmanager

LOG = logging.getLogger(__name__)


@contextmanager
def _spare_slot(tasks, key):
    resident = "task:" + key
    reserved = tasks.residents
    if reserved and not reserved.claim_spare(resident):
        yield False
        return
    try:
        yield True
    finally:
        if reserved and key not in tasks._leases:
            reserved.release(resident)
            tasks.scheduler.wake()


def prepare_personal(tasks, key, digest):
    """Mount a personal directory only on a private single-task lease."""
    if not tasks.pool.limit or not re.fullmatch(r"[a-f0-9]{32}", key):
        return
    try:
        if digest and tasks.environments.status(digest) not in ("ready", "not_required"):
            return
        with tasks._task_locks.hold(key):
            if key in tasks._leases or tasks.scheduler.status()["pending"]:
                return
            root = tasks.root / key
            marker = root / "personal-space-key"
            if (root / "finalizing").exists():
                return
            if root.is_symlink() or marker.is_symlink() or not marker.is_file():
                return
            owner = marker.read_text(encoding="ascii")
            if not re.fullmatch(r"[a-f0-9]{64}", owner):
                return
            if not (root / "work").is_dir() or (root / "work").is_symlink():
                return
            with _spare_slot(tasks, key) as available:
                if available:
                    tasks._get_or_create(key, digest, owner, reserved_until=time.time() + 120)
    except Exception:
        LOG.warning("Private task preparation deferred to normal admission", exc_info=True)
