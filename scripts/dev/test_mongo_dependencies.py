"""Regression checks for local MongoDB dependency synchronization."""

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from ensure_mongo_dependencies import ensure


class MongoDependencyTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.requirements = Path(self.directory.name) / "requirements.txt"
        self.requirements.write_text("motor==3.6.1\npymongo==4.9.2\n")

    def test_matching_versions_do_not_install(self):
        with patch("ensure_mongo_dependencies.version", side_effect=["3.6.1", "4.9.2"]), patch("ensure_mongo_dependencies.subprocess.check_call") as install:
            ensure(self.requirements)
            install.assert_not_called()

    def test_mismatch_installs_both_pins_together(self):
        with patch("ensure_mongo_dependencies.version", return_value="3.7.1"), patch("ensure_mongo_dependencies.subprocess.check_call") as install:
            ensure(self.requirements)
            install.assert_called_once()
            self.assertEqual(install.call_args.args[0][-2:], ["motor==3.6.1", "pymongo==4.9.2"])

    def test_unpinned_pair_fails_before_installing(self):
        self.requirements.write_text("motor>=3\npymongo==4.9.2\n")
        with patch("ensure_mongo_dependencies.subprocess.check_call") as install:
            with self.assertRaises(RuntimeError):
                ensure(self.requirements)
            install.assert_not_called()


if __name__ == "__main__":
    unittest.main()
