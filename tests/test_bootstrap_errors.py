#!/usr/bin/env python3
"""Regression tests for first-run dependency bootstrap diagnostics."""

from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import build


class BuildBootstrapErrorTests(unittest.TestCase):
    def assert_system_exit_with_message(self, callback, expected_status, *messages):
        stderr = StringIO()
        with redirect_stderr(stderr):
            with self.assertRaises(SystemExit) as raised:
                callback()

        self.assertEqual(raised.exception.code, expected_status)
        diagnostic = stderr.getvalue()
        for message in messages:
            self.assertIn(message, diagnostic)

    def test_build_css_names_missing_setup_command(self):
        missing_command = FileNotFoundError(
            2,
            "No such file or directory",
            build.TAILWIND_SETUP,
        )
        with patch("build.subprocess.run", side_effect=missing_command) as run:
            self.assert_system_exit_with_message(
                build.build_css,
                1,
                "Cannot bootstrap Tailwind CSS",
                "required command is missing",
                "Setup step: scripts/ensure-tailwind.sh downloads the standalone CLI.",
            )

        run.assert_called_once_with(
            [build.TAILWIND_SETUP, build.TAILWINDCSS],
            cwd=build.ROOT_DIR,
            check=True,
        )

    def test_build_css_names_failed_download_setup(self):
        setup_failure = subprocess.CalledProcessError(23, [build.TAILWIND_SETUP])
        with patch("build.subprocess.run", side_effect=setup_failure) as run:
            self.assert_system_exit_with_message(
                build.build_css,
                23,
                "Tailwind CSS bootstrap failed",
                "Setup step: scripts/ensure-tailwind.sh must download the standalone CLI.",
            )

        run.assert_called_once_with(
            [build.TAILWIND_SETUP, build.TAILWINDCSS],
            cwd=build.ROOT_DIR,
            check=True,
        )


class TailwindScriptErrorTests(unittest.TestCase):
    def test_download_failure_names_repair_step(self):
        script = Path(__file__).resolve().parents[1] / "scripts" / "ensure-tailwind.sh"
        with tempfile.TemporaryDirectory() as directory:
            temporary = Path(directory)
            fake_bin = temporary / "bin"
            fake_bin.mkdir()
            fake_curl = fake_bin / "curl"
            fake_curl.write_text("#!/usr/bin/env bash\nexit 42\n", encoding="utf-8")
            fake_curl.chmod(0o755)

            target = temporary / "tailwindcss"
            environment = os.environ.copy()
            environment["PATH"] = f"{fake_bin}{os.pathsep}{environment['PATH']}"
            environment["TAILWIND_VERSION"] = "v-test-bootstrap"
            result = subprocess.run(
                ["bash", str(script), str(target)],
                capture_output=True,
                text=True,
                env=environment,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Tailwind CLI download failed", result.stderr)
            self.assertIn("Check network access or set TAILWIND_VERSION", result.stderr)
            self.assertFalse(target.exists())
            self.assertFalse(Path(f"{target}.version").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)