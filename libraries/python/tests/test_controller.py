import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace

from xarm.controller import Controller
from xarm.servo import Servo


class ControllerTests(unittest.TestCase):

    def setUp(self):
        self.arm = Controller.__new__(Controller)
        self.arm.debug = False
        self.arm._is_serial = False
        self.arm._device = Mock()
        self.arm._input_report = []

    def report(self, command, payload):
        self.arm._device.read.return_value = [
            0x55, 0x55, len(payload) + 2, command, *payload
        ]

    def test_usb_serial_number(self):
        device = Mock()
        hid = SimpleNamespace(device=lambda: device)

        with patch.dict("sys.modules", {"hid": hid}):
            Controller("USBMM32F103RB")

        device.open.assert_called_once_with(
            0x0483, 0x5750, "MM32F103RB"
        )

    def test_usb_default_device(self):
        device = Mock()
        hid = SimpleNamespace(device=lambda: device)

        with patch.dict("sys.modules", {"hid": hid}):
            Controller("USB")

        device.open.assert_called_once_with(0x0483, 0x5750)

    def test_empty_usb_response(self):
        self.arm._device.read.return_value = []
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_short_usb_header(self):
        self.arm._device.read.return_value = [0x55]
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_invalid_signature(self):
        self.arm._device.read.return_value = [
            0x00, 0x55, 0x04, 0x0F, 0xFD, 0x1D
        ]
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_unexpected_command(self):
        self.report(0x15, [0xFD, 0x1D])
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_invalid_length(self):
        self.arm._device.read.return_value = [
            0x55, 0x55, 0x01, 0x0F
        ]
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_truncated_payload(self):
        self.arm._device.read.return_value = [
            0x55, 0x55, 0x04, 0x0F, 0xFD
        ]
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_battery_voltage(self):
        self.report(0x0F, [0xFD, 0x1D])
        self.assertAlmostEqual(
            self.arm.getBatteryVoltage(), 7.677
        )

    def test_hid_padding(self):
        self.arm._device.read.return_value = [
            0x55, 0x55, 0x04, 0x0F, 0xFD, 0x1D,
            *([0] * 58)
        ]
        self.assertAlmostEqual(
            self.arm.getBatteryVoltage(), 7.677
        )

    def test_battery_payload_too_short(self):
        self.report(0x0F, [0xFD])
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_serial_voltage(self):
        self.arm._is_serial = True
        self.arm._device.read.side_effect = [
            bytes([0x55, 0x55, 0x04, 0x0F]),
            bytes([0xFD, 0x1D])
        ]
        self.assertAlmostEqual(
            self.arm.getBatteryVoltage(), 7.677
        )
        self.assertEqual(
            [c.args for c in self.arm._device.read.call_args_list],
            [(4,), (2,)]
        )

    def test_serial_timeout(self):
        self.arm._is_serial = True
        self.arm._device.read.return_value = b""
        self.assertIsNone(self.arm.getBatteryVoltage())

    def test_servo_position(self):
        self.report(0x15, [1, 1, 0xF4, 0x01])
        self.assertEqual(self.arm.getPosition(1), 500)

    def test_servo_angle(self):
        self.report(0x15, [1, 1, 0xF4, 0x01])
        self.assertEqual(
            self.arm.getPosition(1, degrees=True), 0.0
        )

    def test_servo_no_response(self):
        self.arm._device.read.return_value = []
        with self.assertRaisesRegex(Exception, "recv error"):
            self.arm.getPosition(1)

    def test_servo_wrong_id(self):
        self.report(0x15, [1, 2, 0xF4, 0x01])
        with self.assertRaisesRegex(Exception, "servo ID"):
            self.arm.getPosition(1)

    def test_servo_invalid_count(self):
        self.report(0x15, [2, 1, 0xF4, 0x01])
        with self.assertRaisesRegex(Exception, "invalid response"):
            self.arm.getPosition(1)

    def test_multiple_servos_out_of_order(self):
        servos = [Servo(1), Servo(2)]
        self.report(
            0x15,
            [2, 2, 0x58, 0x02, 1, 0x90, 0x01]
        )
        self.arm.getPosition(servos)
        self.assertEqual(servos[0].position, 400)
        self.assertEqual(servos[1].position, 600)


if __name__ == "__main__":
    unittest.main()
