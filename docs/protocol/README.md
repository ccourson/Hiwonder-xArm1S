# xArm1S and LeArm controller protocol

**Draft specification v0.1.0**

This independent specification documents the controller-level packet protocol
used by the project's Arduino, Python and browser implementations. It is not
an official Hiwonder specification. It does not describe the separate
individual bus-servo protocol.

The objective is to give all implementations, including the planned JavaScript
SDK, simulator and Chris Forth integration, a shared, testable reference.

## Reading the specification

- [Packet format](packet-format.md)
- [Commands](commands.md)
- [USB HID transport](usb-hid.md)
- [Serial transport](serial.md)
- [Safety](safety.md)
- [Robot profiles](../robots/README.md)
- [Machine-readable fixtures and profiles](../../protocol/README.md)

## Evidence levels

- **Hardware-verified:** a physical robot observation reported by the project
  maintainer, with the transport and model identified.
- **Implementation-derived:** the packet layout is established by existing
  repository code, but this specification does not claim a new hardware test.
- **Unsupported:** a model capability is known to be absent.
- **Unverified:** evidence is insufficient to assert support or behavior.

A synthetic fixture validates a proposed interpretation of bytes; passing it
does not imply successful physical robot operation.

## Sources

The primary implementation references are
[Python controller.py](../../libraries/python/xarm/controller.py),
[Arduino xArmServoController.cpp](../../libraries/arduino/xArmServoController/src/xArmServoController.cpp),
[Visual Basic](../../libraries/visual-basic/) and the
[WebHID experiment](../../experiments/webhid/).

Reported bench observations include USB HID battery-voltage responses from
both physical robot models on ChromeOS, a six-servo xArm1S position-feedback
response and a single-servo xArm1S movement verified through the API
Workbench on December 26, 2026, and a historical xArm1S serial
communication-error beep observation by the project maintainer.

This specification is versioned independently from the libraries.
