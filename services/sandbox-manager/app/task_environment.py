"""Resolve a call's immutable package and image under the task lock."""
from pathlib import Path

import httpx


def prepare_call(tasks, key, digest, owner):
    lease = tasks._leases.get(key)
    if lease:
        if lease.clean or (lease.personal_key or "") != owner:
            raise ValueError("Task workspace isolation mismatch")
        if lease.frozen:
            raise RuntimeError("The script task is already finalizing")
    image = tasks.environments.ready_image(digest) if digest else tasks.image
    if lease:
        compatible = lease.skill_digest == digest and lease.image_ref == image
        if compatible:
            try:
                state = tasks.engine.inspect(lease.container_id)
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code != 404:
                    raise
                state = {}
                compatible = False
            if "Image" in state:
                compatible = (state["Image"] == tasks.engine.image_id(image)
                              and state.get("State", {}).get("Running", True))
        if compatible:
            return lease
        # Keep the scheduler reservation throughout replacement, even at capacity one.
        tasks.dispose(key, replacing=True)
    return tasks._get_or_create(key, digest, owner, image=image)


def runtime_root(owner, digest):
    base = Path("/job/home/work" if owner else "/job/work")
    if not digest:
        return str(base)
    return "/job/environment"



def environment_mount(root, volume, key, digest):
    # Sibling of work: other Skill mounts and script files cannot see this cache.
    relative = f"{key}/environments/{digest}"
    directory = root / relative
    directory.mkdir(parents=True, exist_ok=True)
    directory.chmod(0o777)
    return {
        "Type": "volume", "Source": volume, "Target": "/job/environment",
        "VolumeOptions": {"Subpath": relative, "NoCopy": True},
    }
