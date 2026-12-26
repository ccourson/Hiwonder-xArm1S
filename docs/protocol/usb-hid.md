# USB HID transport

Both tested models advertise the same USB identifiers:

| Field | Observed value |
| --- | --- |
| Vendor ID | 0x0483 |
| Product ID | 0x5750 |
| Manufacturer (USB descriptor) | MyUSB_HID |
| Product | LOBOT |
| Report ID | 0 |
| Input report data size | 64 bytes |
| Output report data size | 64 bytes |

The identifiers do not distinguish xArm1S from LeArm. Require explicit
model selection for model-dependent operations. Do not infer the model
from a serial number, or automatically probe unsupported commands.

## WebHID

The project experiment established that WebHID can open and communicate
with both physical robots on the ChromeOS host.

- Request permission from the user in a secure browser context.
- Pass report ID 0 separately to `device.sendReport(0, data)`.
- Construct a 64-byte output report, copy the logical frame at offset 0,
  and zero-fill unused bytes.
- Receive input report data at offset 0, with the report ID separate.
- Check the ID and the declared packet length. Ignore all bytes beyond
  the declared packet boundary; observed reports contained nonzero
  trailing bytes of unknown significance.

Do not transmit a 65-byte report body with a leading ID byte through WebHID.
HIDAPI is different: the existing Python implementation provides the
leading report-ID byte to its write API; its logical input frame starts
at offset 0. The separate historical raw HID example illustrates padding.
The USB library API determines how the ID is supplied.

## Hardware observations

Both physical robots returned valid voltage responses to the same request:

| Model | Declared response frame (hex) | Voltage |
| --- | --- | --- |
| xArm1S | 55 55 04 0F E7 1D | 7.655 V |
| LeArm | 55 55 04 0F 21 1D | 7.457 V |

Only declared frame bytes are reproduced here. The fixtures may use
synthetic trailing report data to check parser behavior, not captured
unused bytes.

## ChromeOS

The ChromeOS browser was able to communicate even though the devices were
not visible to the Chromebook's Debian Linux container. USB visibility
depends on the environment and device sharing. Linux udev rules cannot
make a USB device appear in a container that has not been given access.
