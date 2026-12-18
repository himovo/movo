"""Hand staged DSH profile directories to the sandbox runtime user."""

from __future__ import annotations

import os
import stat
import sys
from pathlib import Path


RUNTIME_UID = 1000
RUNTIME_GID = 1000


def ensure_profile_directory_ownership(domain: Path, profile_home: Path) -> None:
    """Make both parent directories writable by the DSH runtime on Linux."""
    if sys.platform != "linux":
        return
    for path in (domain, profile_home):
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode):
            raise ValueError(f"DSH profile storage path is not a directory: {path}")
        if (info.st_uid, info.st_gid) != (RUNTIME_UID, RUNTIME_GID):
            os.chown(path, RUNTIME_UID, RUNTIME_GID)
        if info.st_mode & stat.S_IRWXU != stat.S_IRWXU:
            os.chmod(path, stat.S_IMODE(info.st_mode) | stat.S_IRWXU)
