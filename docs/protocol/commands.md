# Controller commands

All IDs are hexadecimal. Payload layouts exclude the header. Fields marked
u16 are unsigned 16-bit little-endian values.

| ID | Meaning | Request payload | Response/event evidence |
| --- | --- | --- | --- |
| 03 | Move servos | count, duration (u16 ms), repeated ID + position (u16) | Existing code sends without awaiting a reply |
| 06 | Run action group | group, repetitions (u16) | Arduino implementation |
| 07 | Stop action group | Empty | Arduino also recognizes a stop event |
| 08 | Action group ended | Not a request | Arduino recognizes event command; payload not established |
| 0B | Set action-group speed | group, percent (u16) | Arduino implementation |
| 0F | Get battery voltage | Empty | Two-byte millivolt value, hardware-verified on USB HID for both models |
| 14 | Release servo torque | count, repeated servo ID | Existing code sends without awaiting a reply |
| 15 | Get servo positions | count, repeated servo ID | count, repeated ID + position (u16); hardware-verified via WebHID on xArm1S only |

Support and verification are described separately in the
[robot profiles](../robots/README.md). Except where noted, layouts are
implementation-derived, not new physical test results. Not awaiting a reply
does not establish that firmware never emits one.

## 0x03 — Move servos

For N servos the payload is 3 + 3N bytes. The count and ID fields are
single bytes. A synthetic xArm1S example encodes servo 1, position 500,
duration 1000 ms:

```text
55 55 08 03 01 E8 03 01 F4 01
```

The wire position is a raw integer. Interpret and constrain it using the
selected model and configured mechanical limits. The xArm1S Python library
also provides angle conversions; those are software-level conveniences,
not additional wire fields. A host-side wait is not motion-completion
feedback.

## 0x15 — Get servo positions

Request servo IDs 1 and 2:

```text
55 55 05 15 02 01 02
```

Synthetic response, intentionally in a different order:

```text
55 55 09 15 02 02 BC 02 01 F4 01
```

Match records by ID, not packet order. Reject duplicate IDs, mismatched
counts, unexpected IDs, malformed lengths and out-of-range positions.
The LeArm has no position feedback, so this command must not be exposed as
a supported LeArm feature.

### Hardware-verified six-servo exchange (December 26, 2026)

The maintainer captured this logical request and response from the physical
xArm1S using WebHID in the API Workbench. The request asks for all six IDs:

```text
TX: 55 55 09 15 06 01 02 03 04 05 06
RX: 55 55 15 15 06 01 1A 02 02 FD 01 03 0A 02 04 F6 01 05 E6 01 06 F0 01
```

The response contains six ID/position pairs: 1=538, 2=509, 3=522, 4=502,
5=486 and 6=496. These are observed raw positions, not recommended
motion targets. The capture confirms the six-servo request/response layout,
not a general timing guarantee or WebSerial compatibility.

The exact declared packets are retained in
[servo-position.json](../../protocol/fixtures/servo-position.json).
The earlier synthetic out-of-order response remains useful for testing
ID-based matching.

## 0x14 — Release servo torque

The payload contains a count followed by that many servo IDs. The historical
libraries offer an all-servo convenience method targeting IDs 1–6.

Torque release is not an emergency stop: gravity may move an unsupported
arm. See [safety](safety.md).

## 0x06, 0x07, 0x08, 0x0B — Action groups

The Arduino implementation supplies the request encodings for run, stop and
speed. The event parser recognizes stop (0x07) and end (0x08), but does not
establish the complete event payload. Valid group numbers, repeat special
values, speed bounds and model/firmware compatibility require verification.
Do not automatically execute action groups during discovery or connection.

## 0x0F — Battery voltage

The reply contains exactly two bytes, interpreted as millivolts. Divide by
1000 for volts. Voltage readings are not a state-of-charge estimate.

## Historical audible error response (not a framed command)

The Arduino `beep()` helper writes a standalone raw byte 0x00 to the serial
stream, rather than sending a normal controller packet. Chris Courson
discovered that this elicits an audible communication-error response on the
xArm1S and used it as a convenient beep.

This is an intentional use of error behavior, not evidence of a documented
beep command. It has been tested by the maintainer on xArm1S serial only.
LeArm and USB HID behavior are untested. It must not be part of ordinary
connection, identification or health-check logic.
