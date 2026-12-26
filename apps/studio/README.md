# xArm Studio

**Version 0.1.0** · First graphical control and motion programming application.

Studio uses the same JavaScript SDK and robot profiles as [API Workbench](../api-workbench/).
It is intentionally a static browser application with no build step, backend, or additional
runtime dependencies.

## Run

From the repository root:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000/apps/studio/> in Chrome or another compatible browser.
Serve the repository root rather than the app directory: the SDK imports the shared protocol
profiles. Physical WebHID/WebSerial requires browser support, a secure context, permission,
and an explicit device selection.

## Start with a virtual robot

1. Select **xArm1S** and **Virtual robot**, then connect.
2. Read supply voltage and positions. Optionally enable live feedback (every 1.5 seconds
   when idle).
3. Adjust targets with the sliders or the numeric inputs. Select the servos to include
   in a movement. Editing targets never transmits a command.
4. Name the current six-servo draft and choose **Save targets**. Adjust a few values,
   enter a new name, and save another pose.
5. Select each pose in the library and add it to the sequence with the desired duration.
   Reorder steps using the arrow buttons, edit their durations, or remove them.
6. Arm virtual movement and choose **Play sequence**. Feedback is read after each step
   where supported. Playback ends disarmed. Stop prevents further steps; it does not
   cancel a command already sent.
7. For manual virtual motion, arm movement and choose **Send selected targets**.

The virtual robot interpolates raw positions over time; it is not a mechanical or collision
simulator. The LeArm profile uses its own nominal raw pulse ranges, and neither a physical
nor a virtual LeArm provides servo position feedback. Its saved targets are not measurements.

## Poses and sequences

Each robot model has its own pose library and sequence. A saved pose contains all six
raw target positions. A sequence references saved poses and specifies a duration in
milliseconds per step. Replacing a pose updates every step that references it.

**Load targets** and **Copy feedback to targets** only change the draft. **Capture feedback**
performs a new position read and saves it as a pose (xArm1S only). When physically armed,
loading a pose or copying feedback disarms the session first.

Projects are saved to browser local storage by model. Export a JSON file to keep a backup
or transfer a project to another browser. Import validates the schema, model, servo IDs,
ranges, duration, and pose references before replacing the selected model's project.
Importing does not send commands and disarms any existing movement authorization.
Browser storage is tied to the origin, and may be cleared or unavailable.

## Physical hardware

The USB VID/PID are shared by xArm1S and LeArm. Select the model manually and verify the
device before arming. Start with read-only operations and disconnect any other application
using the controller.

Only supervised **xArm1S / WebHID** manual movement is enabled. This uses the existing
SDK policy:

- Explicit physical confirmation before capturing a six-servo baseline.
- One servo per command, at most 20 raw units from the captured baseline and fresh
  preflight feedback, with a duration of 1000–5000 ms.
- Each move requires its own confirmation. Editing a target, duration, or selection
  clears that confirmation.
- The SDK reads back positions after the commanded duration plus its settling interval.
  A mismatch outside tolerance, an envelope violation or a fault can disarm motion.
- No automatic retries, no automatic movement from a slider, and no physical sequence
  playback. LeArm and WebSerial physical movement are not enabled in this version.

Support the robot, clear its working volume and keep immediate access to its physical
power control. These software checks are experimental restrictions, not verified
mechanical limits or safety-rated protections. Disarming does not stop an already
transmitted command. See [robot safety](../../docs/protocol/safety.md).

## Tests

Node.js 22 or 24 is recommended:

```sh
npm --prefix apps/studio test
```

Tests cover project validation, model isolation, JSON round trips, sequencing and stopping,
motion authorization, and the browser-script event wiring using mock DOM and transport
objects. Real browser layout, device permissions, and mechanical behavior require manual
testing.

## Next development milestones

- Joint calibration and model-specific mechanical limits.
- A visual robot representation with a documented joint mapping.
- Hardware verification of additional movement commands before enabling physical
  sequence playback.
- Gamepad input, action groups, and Forth integration through the shared SDK.
