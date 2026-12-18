"""Keep the local MongoDB driver pair aligned with each service's requirements."""

from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
import subprocess
import sys


def ensure(requirements: Path) -> None:
    pins = {}
    for line in requirements.read_text().splitlines():
        name, separator, expected = line.strip().partition("==")
        if separator and name in {"motor", "pymongo"}:
            pins[name] = expected
    if set(pins) != {"motor", "pymongo"}:
        raise RuntimeError("Both MongoDB driver versions must be pinned")
    for name, expected in pins.items():
        try:
            installed = version(name)
        except PackageNotFoundError:
            installed = None
        if installed != expected:
            print("Synchronizing MongoDB drivers with service requirements...", flush=True)
            subprocess.check_call([
                sys.executable, "-m", "pip", "install",
                *(f"{package}=={release}" for package, release in pins.items()),
            ])
            break


if __name__ == "__main__":
    ensure(Path(sys.argv[1]))
