# xArm JavaScript SDK

**Version 0.1.0 — initial read-only controller API**

Browser-native JavaScript ES modules for the Hiwonder xArm1S and LeArm.
No backend, transpiler, bundler or runtime npm dependencies are required.

The SDK is designed as a common foundation for xArm Studio, API Workbench,
Chris Forth and future virtual robot experiments. This initial release
provides battery-voltage reads for both models and position feedback for
xArm1S. The LeArm is supported but has no position feedback.

## Quick start

From the repository root:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000/libraries/javascript/examples/battery-voltage/>.
Serve the **repository root**, because the ES modules import the canonical
JSON robot profiles in `protocol/profiles/`. Use a modern browser supporting
JSON module import attributes. WebHID and WebSerial require a secure context
(e.g. localhost or HTTPS), browser support and explicit device permission.
Verify that ChromeOS has not assigned the USB device exclusively to Linux.

The example defaults to the virtual robot and transmits nothing on connect.
Choose the actual robot model, select the transport, click **Connect**, then
click **Read battery voltage**. Disconnect before physically exchanging
robots or adapters. The virtual results are simulated and labeled as such.

## Browser API

Import from a module script served with the repository contents:

```js
import {
  Controller, WebHIDTransport, WebSerialTransport, VirtualTransport,
} from "/libraries/javascript/src/index.js";

// Examples: a WebHID chooser must be invoked directly from a user action.
const button = document.querySelector("#connect");
button.addEventListener("click", async () => {
  let arm;
  try {
    const transport = await WebHIDTransport.request();
    // Explicit model selection is required; USB IDs are identical.
    arm = new Controller({ model: "xarm1s", transport });
    await arm.connect();
    console.log(await arm.getBatteryVoltage(), "V");
  } catch (error) {
    console.error(error.code, error.message);
  } finally {
    await arm?.disconnect();
  }
});
```

Use `await WebSerialTransport.request()` instead when selecting a serial
adapter (9600 baud, 8N1, no flow control). WebSerial is preliminary:
the settings come from previous implementations and the browser transport
has not yet been physically verified. Confirm adapter wiring and voltage
levels separately before connecting hardware.

Work without hardware:

```js
const arm = new Controller({
  model: "xarm1s",
  transport: new VirtualTransport("xarm1s"),
});

await arm.connect();
try {
  console.log(await arm.getBatteryVoltage());   // simulated 7.655 V
  console.log(await arm.getPosition(1));       // simulated raw units
  console.log(await arm.getPositions([1, 2])); // [{ id: 1, position: 500 }, ...]
} finally {
  await arm.disconnect();
}
```

## API reference

| Export / method | Result or behavior |
| --- | --- |
| `new Controller({ model, transport, timeoutMs })` | Requires explicit model; default timeout 1000 ms |
| `connect()` / `disconnect()` | Open/close transport without sending commands |
| `getBatteryMillivolts()` | Integer millivolts |
| `getBatteryVoltage()` | Number of volts |
| `getPosition(id)` | Raw integer servo position, xArm1S only |
| `getPositions(ids?)` | Array of { id, position } in requested order; defaults to all six IDs |
| `state` | disconnected, connecting, connected, faulted or disconnecting |
| `profile` | Read-only canonical robot profile |
| `lastError` | Most recent session fault |
| `PROFILES`, `getProfile(model)` | Shared model-specific metadata |
| `protocol` | Pure logical packet, HID wrapping, serial parsing and command encoding helpers |
| `XArmError` | SDK error with a stable `code` (native browser errors may also propagate) |

All controller I/O methods are asynchronous. A second request while one is
outstanding is rejected with `busy`. The timeout covers transmission and
reply. A malformed, unexpected or missing response, disconnect event, or
uncertain write faults the session. Explicitly disconnect and reconnect
before making another request; no commands are automatically replayed.
The controller does not provide a transaction ID; reconnecting minimizes,
but does not guarantee elimination of, late traffic from firmware.

## Deliberate scope

- The read-only controller API includes xArm1S position feedback,
  hardware-verified for a six-servo request via WebHID on December 26, 2026.
  Physical WebSerial verification is still pending.
- The protocol codec includes pure movement, torque-release and action-group
  encoders so all shared conformance fixtures can be tested. There is no
  high-level movement, raw error beep, torque release or action-group
  execution method in this release. Encoding a packet does not make motion
  physically safe. Advanced users of low-level transports are responsible
  for their use.
- The virtual transport models deterministic readings only. It is a
  transport test double and first step toward a simulator, not a kinematic
  or physics simulation. No physical movement occurs in the example.
- HID report ID 0 is separate from the 64-byte WebHID data buffer.
- The serial parser is strict and fails closed on malformed framing instead
  of attempting automatic resynchronization. Fragmented and concatenated
  frames are supported.
- The SDK is local to the repository and not published on npm.

See [protocol documentation](../../docs/protocol/README.md),
[robot profiles](../../docs/robots/README.md) and
[safety guidance](../../docs/protocol/safety.md).

## Development

Node.js 20.10 or later is required for the built-in test runner and JSON
module imports; CI targets Node.js 22 and 24. There is nothing to install.

From the repository root:

```sh
python3 protocol/validate.py
npm --prefix libraries/javascript test
```

The tests reuse the shared protocol fixture JSON files. Node mocks exercise
WebHID, WebSerial, request timing, errors, cleanup and model restrictions.
No test opens a physical robot, and no CI job sends robot commands.
The browser example provides a separate manual hardware test.

## License

[MIT](LICENSE).
