# xArm Studio

**Version 0.2.0** · Graphical robot control, motion programming and interactive 3D pose visualization.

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

## Interactive 3D pose viewer

Select a model and use the **Display** menu:

| Display | Meaning |
| --- | --- |
| Draft targets | Schematic pose corresponding to the editable raw targets; no connection required. |
| Virtual state | The connected virtual transport's internal state, including in-flight interpolated movement. |
| Last position feedback | The last complete position read (xArm1S only), whether simulated protocol feedback or physical device feedback. |
| Compare with targets | Solid virtual state or last complete feedback, plus a dashed draft-target overlay. |

Connecting a virtual robot starts in comparison mode. Change a slider or load a pose
to preview the new target without moving the robot. Arm and send or play a sequence to
see the solid virtual robot move toward the target. The renderer samples the same
interpolation used by the virtual transport, not a second animation timeline. It does
not send position requests on each frame. LeArm virtual state is available even though
LeArm has no servo-feedback command; it is explicitly labeled simulator state.

Drag to orbit, Shift-drag (or right/middle drag) to pan, and scroll to zoom. Use
**Reset**, **Front**, **Side**, **Top**, and the zoom buttons to change the camera.
The canvas also supports arrow keys to orbit, Shift+arrows to pan, plus/minus to zoom,
and Home to reset. Click joint markers or choose an inspection item to highlight
its role and show the raw value and illustrative angle. These actions cannot change
the movement selection or transmit commands.

The two models use separate original schematic geometry and the maintainer-confirmed
default servo mapping:

| Servo | Display joint |
| --- | --- |
| 1 | Gripper |
| 2 | Wrist roll |
| 3 | Wrist pitch |
| 4 | Elbow |
| 5 | Shoulder |
| 6 | Base yaw |

The maintainer also confirmed that an xArm1S with all six raw positions at
500 stands straight upright, with the gripper half open. Its default display
calibration therefore sets all five rotational joints to zero at 500, and the
gripper to the midpoint of its illustrative 0–48 degree opening scale. The
LeArm neutral pose is still illustrative and unchanged.

Other angle conversions, joint directions, gripper aperture and link dimensions
are **not hardware-calibrated**. In **Display calibration**, adjust a role's servo ID, raw center,
direction, degrees per raw unit, illustrative angle at center, and the three link
lengths in arbitrary display units. Each role must use a unique servo ID. The visual
gripper opening is limited to 0–48 display degrees; this is not a physical limit.
The raw position scale for LeArm is illustrative rather than a measured angle
conversion. Apply or restore the display settings separately for each model. Settings
are stored locally under a viewer-specific key, independent of pose projects; they
are not included in the existing project JSON. This release does not change the
project format or motion authorization policy. If a display calibration was saved
before the xArm1S neutral-pose correction, select xArm1S and use **Restore defaults**
to adopt the corrected calibration; this resets the selected model's custom display
settings only (not saved poses or sequences).

The Canvas renderer performs genuine 3D rigid transforms and perspective projection
with shaded mesh faces, without external assets, WebGL, or runtime dependencies. It
renders on demand and animates while the selected virtual state is moving. It is
a schematic educational pose display, not measured CAD, physics, collision detection,
inverse kinematics, or safety equipment. Never use it to infer physical clearance,
actual joint limits, or a safe robot position.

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
motion authorization, 3D joint transforms, camera projection, source isolation, calibration
validation and persistence, simulator snapshot interpolation, rendering and browser-script
event wiring using mock DOM, canvas and transport objects. Real browser layout,
device permissions, and mechanical behavior require manual testing.

## Next development milestones

- Physically verify the assumed servo-to-joint mapping, joint direction and measured geometry.
- Determine model-specific mechanical limits independently of display calibration.
- Hardware verification of additional movement commands before enabling physical
  sequence playback.
- Gamepad input, action groups, and Forth integration through the shared SDK.
