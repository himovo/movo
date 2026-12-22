"""Python entry point for code execution in an isolated task container."""

from __future__ import annotations

from .runner_bootstrap import runner_bootstrap


RUNNER_SOURCE = runner_bootstrap("network access is disabled for this execution") + r'''
import errno
import inspect

# The container has a read-only root, a private writable task workspace, and
# an optional read-only Skill mount. Filesystem isolation belongs to Docker;
# Python-level open hooks also block legitimate package and tool reads.
os.chdir(context.get("work_dir") or "/job/work")
environment_root = os.environ.get("MOVO_ENV_ROOT") or context.get("work_dir") or "/job/work"
if os.environ.get("MOVO_ENV_ROOT"):
    os.makedirs(os.path.join(environment_root, "tmp"), exist_ok=True)
dependency_dir = os.path.join(environment_root, ".dependencies", "python")
if os.path.isdir(dependency_dir):
    sys.path.insert(0, dependency_dir)
spec = importlib.util.spec_from_file_location("movo_task_plugin", plugin_path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
run = getattr(module, "run", None)
if not callable(run):
    raise RuntimeError("code execution must define run(inputs, context)")
inputs = payload.get("inputs") or {}
module.skill_dir = context.get("skill_dir") or ""
signature = inspect.signature(run)
for arguments in ((inputs, context), (inputs,), ()):
    try:
        signature.bind(*arguments)
    except TypeError:
        continue
    try:
        result = run(*arguments)
    except OSError as error:
        if error.errno != errno.EROFS:
            raise
        raise RuntimeError(
            f"{error}. For final files, pass an absolute path under context['output_dir'] "
            "to the writer. Use context['work_dir'] for intermediate files."
        ) from error
    break
else:
    raise RuntimeError("run() must accept zero, one, or two positional arguments")
if result is None:
    result = {}
if not isinstance(result, dict):
    raise RuntimeError("run(inputs, context) must return a dict")
print(json.dumps(result, ensure_ascii=False))
'''


def runner_source(*, container_isolated: bool = False) -> str:
    if not container_isolated:
        from .runner_source_legacy import RUNNER_SOURCE as LEGACY_RUNNER_SOURCE
        return LEGACY_RUNNER_SOURCE
    return RUNNER_SOURCE
