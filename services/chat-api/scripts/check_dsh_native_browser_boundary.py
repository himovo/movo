from __future__ import annotations

import argparse
import os
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


LEGACY_TOKENS = (
    "local-browser-agent",
    "AgentSidecar",
    "BrowserOwner",
    "RecordingReviewDialog",
    "RecordingPanel",
    "LocalBrowserInterventionPrompt",
    "DesktopAgentBrowserExecutor",
    "browser.task@v1",
    "/agent/connect",
    "from_recording",
)

FORBIDDEN_DIRECTORIES = (
    "services/chat-api/app/browser",
    "services/chat-api/app/enterprise_capabilities/browser",
    "apps/user-web/src/components/browser",
    "apps/user-web/src/composables/browser",
)

SCANNED_SUFFIXES = {
    ".cjs", ".js", ".mjs", ".py", ".ts", ".tsx", ".vue", ".yaml", ".yml",
}

SKIPPED_DIRECTORIES = {
    ".git", ".idea", ".venv", ".vscode", "__pycache__", "dist", "docs", "node_modules", "tests", "venv",
}

SKIPPED_FILES = {
    "scripts/check_open_source_hygiene.py",
    "services/chat-api/scripts/check_dsh_native_code_boundary.py",
    "services/chat-api/scripts/check_dsh_native_browser_boundary.py",
}


@dataclass(frozen=True)
class Occurrence:
    path: str
    token: str


def iter_source_files(root: Path) -> Iterable[Path]:
    for current, directories, filenames in os.walk(root):
        directories[:] = sorted(name for name in directories if name not in SKIPPED_DIRECTORIES)
        current_path = Path(current)
        for filename in sorted(filenames):
            path = current_path / filename
            if path.suffix.lower() not in SCANNED_SUFFIXES:
                continue
            relative = path.relative_to(root)
            if relative.as_posix() in SKIPPED_FILES or ".test." in path.name:
                continue
            yield path


def scan_occurrences(root: Path) -> Counter[Occurrence]:
    found: Counter[Occurrence] = Counter()
    for path in iter_source_files(root):
        text = path.read_text(encoding="utf-8", errors="ignore")
        relative = path.relative_to(root).as_posix()
        for token in LEGACY_TOKENS:
            count = text.count(token)
            if count:
                found[Occurrence(relative, token)] = count
    return found


def main() -> int:
    repo_root = Path(__file__).resolve().parents[3]
    parser = argparse.ArgumentParser(
        description="Reject every production reference to the retired legacy Browser Agent stack."
    )
    parser.add_argument("--root", type=Path, default=repo_root)
    args = parser.parse_args()
    resolved_root = args.root.resolve()

    failures: list[str] = []
    for rel_dir in FORBIDDEN_DIRECTORIES:
        forbidden_path = resolved_root / rel_dir
        if forbidden_path.exists() and any(iter_source_files(forbidden_path)):
            failures.append(f"{rel_dir}: retired directory still exists")

    for occurrence, count in sorted(
        scan_occurrences(resolved_root).items(),
        key=lambda item: (item[0].path, item[0].token),
    ):
        failures.append(f"{occurrence.path}: {occurrence.token!r} occurs {count} time(s)")

    if failures:
        print("DSH native Browser/CUA boundary guard failed:")
        for failure in failures:
            print(f"- {failure}")
        return 1

    print("DSH native Browser/CUA boundary guard passed: zero legacy browser references remain.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
