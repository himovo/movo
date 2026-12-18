"""Run one local document worker with a platform-appropriate process pool."""

import argparse
import fcntl
import hashlib
import os
from pathlib import Path
import platform
import signal
import subprocess
import sys
import tempfile
import time


def worker_command(executable: str, queue: str, system: str, environment: dict) -> list[str]:
    pool = environment.get('ASKAI_DOC_PROCESSING_WORKER_POOL') or ('solo' if system == 'Darwin' else 'prefork')
    command = [executable, '-m', 'celery', '-A', 'app.workers.celery_app:celery_app',
               'worker', '--loglevel=info', f'--queues={queue}', f'--pool={pool}']
    concurrency = environment.get('ASKAI_DOC_PROCESSING_WORKER_CONCURRENCY') or ('1' if pool == 'solo' else '')
    if concurrency:
        if not concurrency.isdigit() or int(concurrency) < 1:
            raise ValueError('Worker concurrency must be a positive integer')
        command.append(f'--concurrency={concurrency}')
    return command


def run_worker(queue: str, log_path: Path) -> int:
    identity = hashlib.sha256(f'{Path.cwd().resolve()}:{queue}'.encode()).hexdigest()[:20]
    lock_path = Path(tempfile.gettempdir()) / f'movo-document-worker-{identity}.lock'
    descriptor = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(descriptor, 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('A document worker for this project and queue is already running.', flush=True)
            return 0

        command = worker_command(sys.executable, queue, platform.system(), os.environ)
        child = None
        stopping = False

        def stop_worker(_signum, _frame):
            nonlocal stopping
            stopping = True
            if child is not None and child.poll() is None:
                try:
                    os.killpg(child.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass

        signal.signal(signal.SIGINT, stop_worker)
        signal.signal(signal.SIGTERM, stop_worker)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        print(f'Document worker log: {log_path.resolve()}', flush=True)
        with log_path.open('ab', buffering=0) as log:
            while not stopping:
                child = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
                if stopping:
                    stop_worker(signal.SIGTERM, None)
                status = child.wait()
                if stopping or status == 0:
                    return 0
                print(f'Document worker exited (status {status}); restarting in 3 seconds.', flush=True)
                time.sleep(3)
    return 0


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--queue', required=True)
    parser.add_argument('--log-file', type=Path, default=Path('document-worker.log'))
    arguments = parser.parse_args()
    raise SystemExit(run_worker(arguments.queue, arguments.log_file))
