"""Prepare immutable dependencies before submitting a script to the execution queue."""
import logging
import os
import time
from pathlib import Path

import httpx


def reserve_clean_task(root: Path, digest: str):
    if os.getenv("MOVO_SANDBOX_CLEAN_SLOTS", "0") == "0":
        return
    url = os.environ["MOVO_SANDBOX_MANAGER_URL"].rstrip("/")
    token = os.environ.get("MOVO_SANDBOX_MANAGER_TOKEN", "")
    if len(token) < 32:
        return
    try:
        with httpx.Client(timeout=2, trust_env=False) as client:
            client.post(f"{url}/v1/clean-slots/reserve", json={"task_id": root.name, "digest": digest},
                        headers={"Authorization": f"Bearer {token}"}).raise_for_status()
    except httpx.HTTPError:
        logging.getLogger(__name__).warning("Clean slot unavailable, using standard admission")


def await_environment(client, url, token, digest, timeout=90, *, cancelled=None):
    deadline = time.monotonic() + timeout
    pause = 0.25
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise RuntimeError("Skill dependencies are still preparing; retry shortly")
        response = client.get(f"{url}/v1/skill-environments/{digest}", timeout=min(10, remaining),
                              headers={"Authorization": f"Bearer {token}"})
        response.raise_for_status()
        state = response.json()["status"]
        if state in ("ready", "not_required"):
            return
        if state != "preparing":
            raise RuntimeError("Skill dependency preparation failed; check sandbox manager logs")
        delay = min(remaining, pause)
        if cancelled is None:
            time.sleep(delay)
        elif cancelled.wait(delay):
            raise RuntimeError("Script cancelled during environment preparation")
        pause = min(3, pause * 2)
