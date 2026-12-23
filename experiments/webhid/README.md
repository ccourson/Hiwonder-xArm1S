# WebHID Experiment

First successful browser-based communication with the
Hiwonder xArm1S and LeArm robotic arms.

## Objective

Determine whether a browser can communicate directly with
the robotic arm controllers without requiring Python,
HIDAPI, native drivers, or a backend API server.

## Hardware validation

Successfully tested on December 23, 2026, using Chrome
on an Acer Chromebook 315.

| Capability | xArm1S | LeArm |
| --- | --- | --- |
| USB detection | Passed | Passed |
| WebHID device selection | Passed | Passed |
| Device open/close | Passed | Passed |
| Command transmission | Passed | Passed |
| Response reception | Passed | Passed |
| Battery voltage | 7.655 V | 7.457 V |

## USB identifiers

Both tested controllers share the following identifiers:

- Vendor ID: 0x0483
- Product ID: 0x5750
- Manufacturer: MyUSB_HID
- Product: LOBOT
- Report ID: 0
- Input report size: 64 bytes
- Output report size: 64 bytes

The USB identifiers alone cannot distinguish the robot models.

## Running the experiment

From this directory:

    python3 -m http.server 8000

Open http://localhost:8000/ in a WebHID-compatible browser.

Connect and power on the robotic arm, then select the
controller or request its battery voltage.

WebHID requires a secure context, such as localhost or HTTPS.

## Verified protocol exchange

Battery voltage request:

    55 55 02 0F

The request is zero-padded to 64 bytes for transmission.
WebHID accepts the report ID as a separate argument.

xArm1S response:

    55 55 04 0F E7 1D

LeArm response:

    55 55 04 0F 21 1D

The voltage payload is an unsigned 16-bit little-endian
integer representing millivolts.

Both controllers returned nonzero bytes beyond the declared
protocol packet length. These trailing bytes must be ignored.

## ChromeOS findings

ChromeOS recognized both controllers, although neither was
detected by HIDAPI within the Linux development environment.

Native browser communication succeeded without Linux USB
passthrough or Linux udev configuration.

## Safety and limitations

This experiment performs read-only battery voltage requests.
It does not transmit servo movement or torque-control commands.

Servo movement, position feedback, WebSerial, and other
browser and operating system combinations remain untested.

This is an experimental proof of concept, not a production SDK.

## Future development

- Shared protocol specification
- JavaScript SDK
- WebHID and WebSerial transports
- API Workbench
- xArm Studio
- Chris Forth hardware integration

## License

MIT. See the repository LICENSE file.
