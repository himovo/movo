"""Local worker pool selection must not fork macOS parser runtimes."""

import unittest

from document_worker import worker_command


class WorkerCommandTests(unittest.TestCase):
    def test_macos_uses_one_nonforking_worker(self):
        command = worker_command('/python', 'documents', 'Darwin', {})
        self.assertIn('--pool=solo', command)
        self.assertIn('--concurrency=1', command)
        self.assertIn('--queues=documents', command)

    def test_linux_preserves_prefork_defaults(self):
        command = worker_command('/python', 'documents', 'Linux', {})
        self.assertIn('--pool=prefork', command)
        self.assertFalse(any(argument.startswith('--concurrency=') for argument in command))

    def test_explicit_pool_and_concurrency_are_respected(self):
        command = worker_command('/python', 'documents', 'Darwin', {
            'ASKAI_DOC_PROCESSING_WORKER_POOL': 'threads',
            'ASKAI_DOC_PROCESSING_WORKER_CONCURRENCY': '2',
        })
        self.assertIn('--pool=threads', command)
        self.assertIn('--concurrency=2', command)

    def test_invalid_concurrency_fails_before_launch(self):
        with self.assertRaises(ValueError):
            worker_command('/python', 'documents', 'Darwin', {'ASKAI_DOC_PROCESSING_WORKER_CONCURRENCY': '0'})


if __name__ == '__main__':
    unittest.main()
