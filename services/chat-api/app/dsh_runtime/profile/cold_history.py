"""Expose one authorized predecessor to the parent host for one rotation only."""
import asyncio
import os
import secrets
import shutil
from contextlib import asynccontextmanager
from pathlib import Path

from .runtime_file_owner import ensure_owned_directory, runtime_owner


def _stage(storage, source_key: str, session_id: str, staging: Path):
    _, journal = storage.predecessor(source_key, session_id)
    owner = runtime_owner(storage.primary_root)
    target = staging / "_no-cwd" / session_id / journal.name
    ensure_owned_directory(target.parent, boundary=staging, owner=owner)
    shutil.copyfile(journal, target)
    os.chown(target, *owner)
    target.chmod(0o600)


@asynccontextmanager
async def staged_history(storage, source_key: str, session_id: str):
    key = secrets.token_hex(32)
    directory = storage.primary_root / key
    try:
        operation = asyncio.create_task(asyncio.to_thread(_stage, storage, source_key, session_id, directory))
        try:
            await asyncio.shield(operation)
        except asyncio.CancelledError:
            await operation
            raise
        yield "journal:" + key
    finally:
        await asyncio.to_thread(shutil.rmtree, directory, True)
