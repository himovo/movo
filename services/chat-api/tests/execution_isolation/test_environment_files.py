import json
import os
import subprocess
import sys

from app.execution_isolation.runner_source import RUNNER_SOURCE


def test_separate_interpreters_preserve_data_and_resolve_private_packages(tmp_path):
    runner = tmp_path / "runner.py"
    runner.write_text(RUNNER_SOURCE)
    plugin = tmp_path / "plugin.py"
    plugin.write_text("""
def run(inputs, context):
    import private_package
    from pathlib import Path
    path = Path(context['work_dir']) / 'result'
    previous = path.read_text() if path.exists() else ''
    path.write_text(previous + private_package.value)
    return {'data': path.read_text()}
""")
    stdin = tmp_path / "stdin.json"
    stdin.write_text(json.dumps({"context": {"work_dir": str(tmp_path)}}))
    expected = ""
    for name in ("default", "a", "b", "a", "default"):
        root = tmp_path if name == "default" else tmp_path / name
        directory = root / ".dependencies" / "python"
        if not directory.exists():
            directory.mkdir(parents=True)
            (directory / "private_package.py").write_text(f"value = {name!r}")
        result = subprocess.check_output(
            [sys.executable, "-I", runner, plugin, stdin],
            env={**os.environ, "MOVO_ENV_ROOT": str(root)}, timeout=10)
        expected += name
        assert json.loads(result)["data"] == expected
