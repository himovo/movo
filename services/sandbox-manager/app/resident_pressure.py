"""Bound repeat waits per task without blocking admissions after capacity returns."""
import logging
from collections import OrderedDict
from contextlib import contextmanager
from threading import Lock
from time import monotonic


class ResidentPressure:
    def __init__(self, root):
        self.signal = root / ".resident-pressure"
        self.blocked = OrderedDict()
        self.lock = Lock()
        self.next_signal = 0

    @contextmanager
    def admit(self, tasks, key, parent):
        residents = tasks.residents

        def available(active):
            return residents.available(key) if residents else tasks._capacity_available(key[5:], active)

        if residents and not residents.available(key):
            now = monotonic()
            with self.lock:
                if now >= self.next_signal:
                    try:
                        self.signal.touch()
                    except OSError:
                        logging.getLogger(__name__).warning("Cannot signal sandbox capacity pressure")
                    self.next_signal = now + 5
                if self.blocked.get(key, 0) > now and not residents.available(key):
                    raise RuntimeError("Resident capacity is full. Stop retrying this script. Retry later when capacity is available.")
        admitted = False
        try:
            with tasks.scheduler.slot(key, parent=parent, ready=available,
                                      reserve=(lambda: residents.claim(key)) if residents else None):
                admitted = True
                with self.lock:
                    self.blocked.pop(key, None)
                yield
        except RuntimeError as exc:
            if not admitted and residents and str(exc) == "Resident capacity is full":
                with self.lock:
                    self.blocked[key] = monotonic() + 120
                    self.blocked.move_to_end(key)
                    if len(self.blocked) > 1024:
                        self.blocked.popitem(last=False)
            raise
