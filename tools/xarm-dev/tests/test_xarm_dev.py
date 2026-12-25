"""Regression tests for the xarm-dev command-line utility."""

import os
import subprocess
import tempfile
import unittest
from pathlib import Path


SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "package/usr/bin/xarm-dev"
)


MOCK_HID = """
import os

mode = os.environ.get("MOCK_HID_MODE", "normal")

if mode == "missing":
    raise ImportError("Simulated missing HIDAPI")

DEVICES = [
    {
        "vendor_id": 0x0483,
        "product_id": 0x5750,
        "manufacturer_string": "MyUSB_HID",
        "product_string": "LOBOT",
        "serial_number": "TEST0001",
        "interface_number": 0,
        "path": b"mock-xarm",
    },
    {
        "vendor_id": 0x1234,
        "product_id": 0x5678,
        "manufacturer_string": "Mock Manufacturer",
        "product_string": "Other HID Device",
        "serial_number": "TEST0002",
        "interface_number": 0,
        "path": b"mock-other",
    },
]


def enumerate(vendor_id=0, product_id=0):
    if mode == "enumeration-error":
        raise OSError("Simulated enumeration failure")

    if mode == "empty":
        return []

    return [
        device for device in DEVICES
        if (not vendor_id or device["vendor_id"] == vendor_id)
        and (not product_id or device["product_id"] == product_id)
    ]


class device:
    def __init__(self):
        self.opened = False

    def open_path(self, path):
        if mode == "denied":
            raise OSError("Permission denied")

        self.opened = True

    def close(self):
        if self.opened:
            with open(os.environ["MOCK_HID_LOG"], "a") as log:
                log.write("closed\\n")

        self.opened = False

    def write(self, *args):
        raise AssertionError("Diagnostics must not transmit commands")
"""


class XArmDevTests(unittest.TestCase):

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)

        self.directory = Path(self.temp.name)
        self.log = self.directory / "hid.log"

        (self.directory / "hid.py").write_text(MOCK_HID)

        self.env = os.environ.copy()
        self.env["PYTHONPATH"] = str(self.directory)
        self.env["MOCK_HID_LOG"] = str(self.log)

    def run_cli(self, *args, mode="normal"):
        env = self.env.copy()
        env["MOCK_HID_MODE"] = mode

        return subprocess.run(
            ["bash", str(SCRIPT), *args],
            env=env,
            cwd=self.directory,
            capture_output=True,
            text=True,
            timeout=15,
        )

    def test_no_arguments(self):
        result = self.run_cli()
        self.assertEqual(result.returncode, 0)
        self.assertIn("Usage:", result.stdout)

    def test_help(self):
        result = self.run_cli("--help")
        self.assertEqual(result.returncode, 0)
        self.assertIn("--check-access", result.stdout)

    def test_short_help(self):
        result = self.run_cli("-h")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Usage:", result.stdout)

    def test_version(self):
        result = self.run_cli("--version")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.strip(), "0.2.0")

    def test_unknown_command(self):
        result = self.run_cli("invalid")
        self.assertEqual(result.returncode, 2)
        self.assertIn("Unknown command", result.stderr)

    def test_invalid_device_option(self):
        result = self.run_cli("devices", "--invalid")
        self.assertEqual(result.returncode, 2)

    def test_excess_device_arguments(self):
        result = self.run_cli(
            "devices", "--all", "--check-access"
        )
        self.assertEqual(result.returncode, 2)

    def test_excess_doctor_arguments(self):
        result = self.run_cli("doctor", "unexpected")
        self.assertEqual(result.returncode, 2)

    def test_excess_init_arguments(self):
        result = self.run_cli("init", "env", "unexpected")
        self.assertEqual(result.returncode, 2)

    def test_init_rejects_existing_directory(self):
        existing = self.directory / "existing"
        existing.mkdir()

        result = self.run_cli("init", str(existing))

        self.assertEqual(result.returncode, 1)
        self.assertIn("not a virtual environment", result.stderr)

    def test_filtered_enumeration(self):
        result = self.run_cli("devices")

        self.assertEqual(result.returncode, 0)
        self.assertIn(
            "Matching USB HID interfaces found: 1",
            result.stdout,
        )
        self.assertIn("LOBOT", result.stdout)
        self.assertIn("0x0483", result.stdout)
        self.assertNotIn("Other HID Device", result.stdout)
        self.assertFalse(self.log.exists())

    def test_unfiltered_enumeration(self):
        result = self.run_cli("devices", "--all")

        self.assertEqual(result.returncode, 0)
        self.assertIn(
            "All USB HID interfaces found: 2",
            result.stdout,
        )
        self.assertIn("LOBOT", result.stdout)
        self.assertIn("Other HID Device", result.stdout)
        self.assertFalse(self.log.exists())

    def test_no_matching_devices(self):
        result = self.run_cli("devices", mode="empty")

        self.assertEqual(result.returncode, 0)
        self.assertIn(
            "No matching USB HID interfaces detected.",
            result.stdout,
        )

    def test_no_devices_unfiltered(self):
        result = self.run_cli(
            "devices", "--all", mode="empty"
        )

        self.assertEqual(result.returncode, 0)
        self.assertIn(
            "No USB HID interfaces detected.",
            result.stdout,
        )

    def test_access_success(self):
        result = self.run_cli("devices", "--check-access")

        self.assertEqual(result.returncode, 0)
        self.assertIn("Open successful", result.stdout)
        self.assertEqual(self.log.read_text(), "closed\n")

    def test_access_denied(self):
        result = self.run_cli(
            "devices", "--check-access", mode="denied"
        )

        self.assertEqual(result.returncode, 1)
        self.assertIn("[FAIL]", result.stdout)
        self.assertIn("Permission denied", result.stdout)

    def test_access_no_devices(self):
        result = self.run_cli(
            "devices", "--check-access", mode="empty"
        )

        self.assertEqual(result.returncode, 1)

    def test_missing_hidapi(self):
        result = self.run_cli("devices", mode="missing")

        self.assertEqual(result.returncode, 1)
        self.assertIn("HIDAPI is not installed", result.stderr)

    def test_enumeration_failure(self):
        result = self.run_cli(
            "devices", mode="enumeration-error"
        )

        self.assertEqual(result.returncode, 1)
        self.assertIn("HID enumeration failed", result.stderr)


if __name__ == "__main__":
    unittest.main()
