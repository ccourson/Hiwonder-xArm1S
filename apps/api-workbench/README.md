# xArm API Workbench

**Version 0.1.0**

An interactive browser-based command explorer and controller-protocol
diagnostic tool, built on the
[JavaScript SDK](../../libraries/javascript/README.md).
Use it with the Hiwonder xArm1S, LeArm, a serial adapter, or a virtual
robot without installing a backend or a runtime dependency.

## Run

From the repository root:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000/apps/api-workbench/>.

Serve the repository root, not this application's directory alone, because
the SDK imports the shared protocol profiles. A modern Chromium-based
browser with a secure context (localhost or HTTPS) is recommended for
WebHID and WebSerial.

## Commands

| Command | Hex | Workbench v0.1.0 |
| --- | --- | --- |
| Battery voltage | 0x0F | Preview or read on xArm1S and LeArm |
| Servo positions | 0x15 | Preview or read on xArm1S; unsupported on LeArm |
| Move servos | 0x03 | Encode only |
| Release servo torque | 0x14 | Encode only |
| Run action group | 0x06 | Encode only |
| Stop action group | 0x07 | Encode only |
| Set action-group speed | 0x0B | Encode only |

Choose a command to see its parameters, wire format and evidence level.
The model-specific profiles are imported through the SDK. The packet
builder uses the SDK's validated encoders, not an independent implementation
of the protocol.

**Encode-only means no transmission.** A preview can be built offline or
while connected, and is explicitly marked PREVIEW in the trace. Connecting
does not send a command. Only the two read operations have a live dispatch
path. The historical raw xArm1S communication-error beep is not exposed.

## Packet trace

The trace displays up to 200 timestamped entries:

- **TX:** a logical packet passed to the transport for transmission; not a
  guarantee that the controller received or executed it.
- **RX:** a logical response delivered by the SDK transport. A packet may
  still fail higher-level response validation and produce an error.
- **PREVIEW:** a packet encoded locally, not transmitted.
- **INFO / ERROR:** connection events and diagnostic messages.

Select a row to inspect the frame's hexadecimal bytes, signature, length,
command and payload fields. **Copy hex** copies the selected logical frame.
**Export JSON** downloads the current history to a local file, with model,
transport, timestamp, direction, command and byte-array fields. No data
is posted to a server. Review the trace before sharing it, especially
native error messages.

The Workbench observes the SDK's *logical* transport interface. It does not
capture raw USB report IDs, unused HID report bytes, USB serial numbers or
individual operating-system serial read chunks. HID report validation
happens inside the SDK; malformed reports may appear as errors without
their original bytes. The historical WebHID experiment remains available
for report-level research.

## First tests

### Virtual mode

1. Select xArm1S and Virtual robot, then Connect.
2. Select Battery voltage and Run read. Expect a simulated 7.655 V.
3. Inspect the TX and RX entries. The reported value is decoded from
   `55 55 04 0F E7 1D`.
4. Select Servo positions, choose one or several IDs and Run read.
   The virtual xArm1S returns 500 raw units for each servo by default.
5. Select Move servos and Build packet. The default xArm1S packet is
   `55 55 08 03 01 E8 03 01 F4 01`. Confirm that the new entry is
   PREVIEW, not TX.
6. Disconnect, select LeArm and reconnect. Battery reads return a
   simulated 7.457 V; position feedback is visibly unsupported.
   The default LeArm servo 1 movement preview uses raw position 2000.

### Physical WebHID tests

The SDK's battery-voltage read has been verified by the maintainer with
both physical robot models via WebHID on ChromeOS. On December 26, 2026,
the API Workbench also successfully read all six servo positions from the
physical xArm1S over WebHID. The declared exchange is preserved in the
[shared position fixtures](../../protocol/fixtures/servo-position.json).

1. Connect and power one robot at a time. Select the corresponding model
   explicitly; the USB identifiers are identical.
2. Select USB HID (WebHID) and Connect. The device chooser should open.
3. Run Battery voltage. Expect TX `55 55 02 0F` and a declared RX frame
   beginning `55 55 04 0F`. Actual voltage depends on the power supply.
4. For xArm1S only, safely support the arm, select Servo positions,
   choose servo ID 1, and Run read. Expect TX `55 55 04 15 01 01`.
   Capture the RX packet and decoded position, or the exact error if the
   response is not received. Once a single-servo read succeeds, try all
   six IDs in one request.
5. Disconnect before physically exchanging robots. On LeArm, the
   position feedback command is blocked rather than probed.
6. Export a trace if useful. Do not test motion with this release.

WebSerial support remains preliminary. Confirm the serial adapter's
electrical interface and wiring before use. No hardware WebSerial test is
required for this Workbench milestone.

## Development

Run the shared fixtures, SDK tests and Workbench tests from the root:

```sh
python3 protocol/validate.py
npm --prefix libraries/javascript test
npm --prefix apps/api-workbench test
```

No npm installation is required. The Workbench tests check command
encoding, model restrictions, trace data, decoded packet fields, the
virtual controller, explicit connect and disconnect, fault handling, and
the app's event wiring with DOM doubles. No automated test opens a robot.

See the [protocol specification](../../docs/protocol/README.md) and
[robot safety guidance](../../docs/protocol/safety.md).

## License

[MIT](../../LICENSE).
