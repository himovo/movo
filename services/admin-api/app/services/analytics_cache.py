"""Bounded in-process TTL cache with single-flight locking for analytics reads."""

from __future__ import annotations

import asyncio
from time import monotonic
from typing import Any, Awaitable, Callable

_STORE: dict[str, tuple[float, Any]] = {}
_LOCKS: dict[str, asyncio.Lock] = {}
_MAX_ENTRIES = 256


async def cached_compute(
    key: str,
    ttl_seconds: float,
    loader: Callable[[], Awaitable[Any]],
) -> Any:
    now = monotonic()
    entry = _STORE.get(key)
    if entry is not None and entry[0] > now:
        return entry[1]

    lock = _LOCKS.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _LOCKS[key] = lock

    async with lock:
        now = monotonic()
        entry = _STORE.get(key)
        if entry is not None and entry[0] > now:
            return entry[1]

        value = await loader()
        if len(_STORE) >= _MAX_ENTRIES:
            expired = [k for k, v in _STORE.items() if v[0] <= now]
            for item in expired:
                _STORE.pop(item, None)
                _LOCKS.pop(item, None)
            if len(_STORE) >= _MAX_ENTRIES:
                oldest = next(iter(_STORE))
                _STORE.pop(oldest, None)
                _LOCKS.pop(oldest, None)
        _STORE[key] = (monotonic() + ttl_seconds, value)
        return value


def clear_analytics_cache() -> None:
    _STORE.clear()
    _LOCKS.clear()
