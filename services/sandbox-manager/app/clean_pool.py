"""Single-assignment task containers. Never return an assigned lease to the pool."""
import logging
import os
import shutil
import time
from threading import Lock
from uuid import uuid4

LOG = logging.getLogger(__name__)


class CleanPool:
    def __init__(self, tasks):
        self.tasks = tasks
        self._target_size = int(os.getenv("MOVO_SANDBOX_CLEAN_SLOTS", "0"))
        self.lock = Lock()
        self.hits = self.misses = self.failures = 0
        self.target = ""

    @property
    def limit(self):
        return max(0, min(self._target_size, self.tasks.capacity - 1))

    def status(self):
        with self.tasks._lock:
            return dict(clean_limit=self.limit, clean_ready=sum(lease.clean for lease in self.tasks._leases.values()),
                        clean_hits=self.hits, clean_misses=self.misses, clean_failures=self.failures)

    def refresh(self):
        if not self.lock.acquire(blocking=False):
            return
        try:
            self._refresh()
        except Exception:
            self.failures += 1
            LOG.exception("Clean sandbox maintenance failed")
        finally:
            self.lock.release()

    def _refresh(self):
        tasks = self.tasks
        with tasks._lock:
            leases = list(tasks._leases.items())
        pending = tasks.scheduler.status()["pending"]
        surplus = max(0, sum(lease.clean for _, lease in leases) - self.limit)
        for key, lease in leases:
            if lease.reserved_until and lease.reserved_until < time.time():
                with tasks._task_locks.hold(key):
                    if lease.reserved_until and tasks._leases.get(key) is lease:
                        tasks.dispose(key)
            elif lease.clean and (pending or surplus or lease.skill_digest != self.target or
                                  not self._healthy(lease)):
                tasks.dispose(key)
                surplus = max(0, surplus - 1)
                shutil.rmtree(tasks.root / key, ignore_errors=True)
        if not self.limit or self.status()["clean_ready"] >= self.limit:
            return
        if pending or tasks.scheduler.status()["pending"]:
            return
        digest = self.target
        if digest and not (tasks.root / "skill-cache" / digest).is_dir():
            self.target = ""
            return
        if digest and tasks.environments.status(digest) not in ("ready", "not_required"):
            return
        if len(tasks._leases) + tasks._creating >= tasks.capacity - 1:
            return
        key = uuid4().hex
        if tasks.residents and not tasks.residents.claim_spare("task:" + key):
            return
        try:
            work = tasks.root / key / "work"
            work.mkdir(parents=True)
            work.chmod(0o777)
            tasks._get_or_create(key, digest, "", clean=True)
        except Exception:
            if tasks.residents:
                tasks.residents.release("task:" + key)
            shutil.rmtree(tasks.root / key, ignore_errors=True)
            raise

    def _healthy(self, lease):
        engine = self.tasks.engine
        if lease.skill_digest and not (self.tasks.root / "skill-cache" / lease.skill_digest).is_dir():
            return False
        info = engine.inspect(lease.container_id)
        return (info["State"]["Running"] and not info.get("ExecIDs")
                and info["Image"] == engine.image_id(lease.image_ref)
                and (not lease.skill_digest or
                     (self.tasks.environments._image_name(lease.skill_digest) or self.tasks.image) == lease.image_ref))

    def reserve(self, key, digest):
        if not self.limit or not self.lock.acquire(blocking=False):
            return False
        try:
            tasks = self.tasks
            with tasks._task_locks.hold(key):
                destination = tasks.root / key
                if destination.exists() or key in tasks._leases:
                    return False
                if digest and not (tasks.root / "skill-cache" / digest).is_dir():
                    return False
                self.target = digest
                if digest and tasks.environments.status(digest) not in ("ready", "not_required"):
                    return False
                with tasks._lock:
                    candidates = [(k, v) for k, v in tasks._leases.items() if v.clean and v.skill_digest == digest]
                for slot, lease in candidates:
                    source = tasks.root / slot
                    if not self._healthy(lease) or any((source / "work").iterdir()):
                        continue
                    with tasks._lock:
                        # The running Linux bind mount pins the work directory inode.
                        # Rename its parent on the same volume before any input is staged.
                        if tasks._leases.get(slot) is not lease or destination.exists():
                            continue
                        source.rename(destination)
                        tasks._leases.pop(slot)
                        lease.clean = False
                        lease.reserved_until = time.time() + 120
                        tasks._leases[key] = lease
                        if tasks.residents:
                            tasks.residents.transfer("task:" + slot, "task:" + key)
                        tasks._save()
                    self.hits += 1
                    return True
                self.misses += 1
                return False
        finally:
            self.lock.release()
