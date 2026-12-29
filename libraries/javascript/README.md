# xArm JavaScript SDK

**Version 0.2.3 — passive communication diagnostics**

Browser-native JavaScript ES modules for the Hiwonder xArm1S and LeArm.
No backend, transpiler, bundler or runtime npm dependencies are required.

The SDK is designed as a common foundation for xArm Studio, API Workbench,
Chris Forth and future virtual robot experiments. This release provides battery-voltage reads for both models, position feedback
for xArm1S, virtual servo movement, and experimental controlled xArm1S WebHID
movement. The LeArm has no position feedback; physical LeArm and WebSerial
movement are not enabled.

## Passive diagnostics (v0.2.3)

An optional `onDiagnostic(event)` constructor callback observes logical controller
transmissions, received packets (including unsolicited and ignored packets),
validation outcomes and session faults. An exchange number, expected command and
phase are included when a request is pending. Position reads during movement are
distinguished as pre-move and post-move. Packet arrays are copied before delivery.
A TX event marks an attempted send, never a device acknowledgement.

`WebHIDTransport.subscribeReports(listener)` separately observes copies of complete
HID report bodies, before RX decoding or TX submission, including the report ID.
It returns an unsubscribe function. Events look like
`{ direction: "RX" | "TX", reportId, bytes: [...] }`. This is distinct from logical
controller packets. Padding may include uninitialized bytes; review traces
before sharing. Neither observer sends extra commands, changes validation, or
authorizes motion. Exceptions in observer callbacks are isolated from the SDK.
Keep callbacks lightweight.

## Virtual state snapshots (v0.2.1)

When a `VirtualTransport` is open, `transport.snapshot()` returns a fresh
`{ positions: [{ id, position }, ...], moving: boolean }` sampled at one instant
from its existing interpolator. This is a simulator-only observation API for
visualization; it transmits and emits no protocol packets. It is available
for both virtual models, including LeArm. It does **not** add a servo feedback
command to the LeArm protocol, provide hardware measurements, or authorize
movement. Physical transports do not expose this method.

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
| `motionMode` | virtual, controlled, or unsupported |
| `motionArmed` / `motionBaseline` | Current authorization and physical arming positions |
| `physicalMotionPolicy` | Armed physical policy: bench, full, or null when not physically armed |
| `armMotion({ confirmPhysical, physicalPolicy })` | Explicitly authorize movement; physical mode reads all six positions first; policy defaults to bench |
| `disarmMotion()` | Revoke further movement authorization; not a stop command |
| `moveServo(id, position, durationMs)` | One explicitly authorized servo movement |
| `moveServos(positions, durationMs)` | One or more virtual targets; one physical target in bench mode, up to six with explicit full policy |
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

## Controlled movement (v0.2.0)

The initial movement API starts disarmed on every connection. It never
moves a robot during connection or arming. Virtual movement is allowed on
both models; physical movement is **experimental and limited to xArm1S
WebHID**. Physical LeArm and WebSerial remain read-only where supported.

Start with a virtual xArm1S:

```js
const arm = new Controller({
  model: "xarm1s",
  transport: new VirtualTransport("xarm1s"),
});
await arm.connect();
try {
  await arm.armMotion();
  // This example is virtual only.
  await arm.moveServos([{ id: 1, position: 520 }, { id: 2, position: 480 }], 1000);
  await new Promise(resolve => setTimeout(resolve, 1000));
  console.log(await arm.getPositions([1, 2]));
} finally {
  arm.disarmMotion();
  await arm.disconnect();
}
```

The virtual transport interpolates linearly in raw units over a positive
duration; it does not model force, geometry, collisions or physical
mechanical limits. Virtual LeArm positions change internally but are not
exposed as feedback, matching the model's interface.

For physical development, the API requires explicit
`await arm.armMotion({ confirmPhysical: true })` after the operator checks
the correct model, robot support, working area and access to physical power.
This captures all six live positions as a baseline. The operator must choose
an individual target deliberately. The exported `PHYSICAL_MOTION_POLICY`
enforces this initial test envelope:

| Restriction | Value |
| --- | --- |
| Model / transport | xArm1S / WebHID only |
| Servos per move | One |
| Maximum target change | 20 raw units both from arming baseline and fresh feedback |
| Duration | 1000–5000 ms |
| Readback tolerance | 5 raw units |
| Host settle interval | Duration + 150 ms |

These are conservative **software test restrictions**, not verified safe
travel limits. Even a small movement can pinch, collide, or overload a
robot. No motion is guaranteed safe by the SDK. A new arm operation is
required to establish another baseline.

Applications can opt into the new manual full-range policy on each explicit arming
operation: `armMotion({ confirmPhysical: true, physicalPolicy: "full" })`.
It permits one to six unique nominal-range targets in one command (xArm1S 0–1000)
and a positive unsigned 16-bit duration, without the bench baseline or step
restriction. The policy is fixed while armed and cleared on disarm; callers that
omit it retain the original bench policy. The full range is not a verified
mechanical range. Existing model/transport support is unchanged.

Physical movement reads all six positions immediately before the write.
All-zero-change moves are rejected. Bench mode additionally rejects
out-of-envelope targets and disarms if measured positions leave the arming envelope. The write waits only for **host
transmission**, not a controller acknowledgement. It then waits the
requested duration plus the settle interval and reads positions again.
The result contains `targets`, `durationMs`, `delivery` (sent),
`observedPositions`, `withinTolerance` and `motionArmed`. A tolerance
failure on any selected servo revokes authorization; departure from the baseline
revokes authorization in bench mode. A transport
fault or timeout faults the session, revokes authorization and does not
automatically retry.

The controller serializes the entire physical preflight/write/wait/readback
operation, including concurrent reads. Disarming or disconnecting revokes
authorization but **does not stop motion that may already have been sent**.
Use appropriate physical power control; the SDK is not an emergency stop.
After an uncertain write or missing readback, review the robot before any
new operation.

## Deliberate scope

- Position feedback is hardware-verified for six servos via xArm1S WebHID
  on December 26, 2026. Single-servo movement was also hardware-verified on
  that date via xArm1S WebHID; multi-servo and WebSerial movement remain
  unverified. The initial test envelope is unchanged.
- Torque release, raw error beep and action-group execution remain outside
  the controller API. Their pure encoders remain available for offline
  conformance tests.
- HID report ID 0 is separate from the 64-byte WebHID data buffer.
- The serial parser is strict and fails closed on malformed framing instead
  of attempting automatic resynchronization. WebSerial physical testing
  remains pending.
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
WebHID, WebSerial, request timing, errors, cleanup, model restrictions, virtual
motion and controlled physical-motion authorization/readback.
No test opens a physical robot, and no CI job sends robot commands.
The browser example provides a separate manual hardware test.

## License

[MIT](LICENSE).
