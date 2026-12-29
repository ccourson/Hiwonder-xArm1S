# xArm Studio

**Version 0.3.2** · Compact operator workspace, communication diagnostics, and guided display calibration.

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

## Compact workspace and communication diagnostics (v0.3.2)

Joint controls, movement authorization, and the send action remain on the left at desktop
widths. The right-hand workspace tabs switch between the 3D view, calibration,
pose library/sequence editor, and communication diagnostics without changing the
robot connection, targets, or saved projects. Panels scroll independently when
space is limited; small screens stack vertically. The calibration notebook can
show observations from all joints, without changing the joint selected for fitting.

The **Diagnostics** tab records automatically from connection onward (no extra
robot commands). It shows:

- Timestamped full WebHID report bodies, including report ID, padding and malformed
  reports, before validation. Logical TX/RX packets are recorded separately.
- Model, transport, connection number, logical exchange and phase (arming baseline,
  pre-move read, write, post-move read), request/response shapes and SDK errors.
- Validated results, requested moves, readbacks, and unsolicited or ignored logical packets.
- Manual notes (e.g., describe beeps or observed behavior after a fault).

The list displays up to the latest 60 matching entries; **Export JSON** saves the
full bounded trace of up to 1,500 events and a separate last-fault window (up to
80 events leading to the fault). The trace remains available after disarming,
disconnecting and reconnecting; it is memory-only and starts fresh on page reload.
Clear removes both the rolling trace and fault window. Export before refreshing
or clearing. Raw reports may contain nonzero uninitialized padding; review files
before sharing them. Logical TX means attempted transmission; it is not proof
of device receipt or motion completion.

For hardware investigation, first capture normal unobstructed movement and position
reads. If a fault occurs, add an observation note and export the trace **without
retrying the uncertain move**. A malformed response, missing servo or other
protocol error is not proof of gripper contact or a documented firmware status.
The existing strict validation, disarming and reconnect requirement are unchanged.
Do not intentionally stall the robot or seek mechanical limits during diagnostics.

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

## Guided calibration notebook (v0.3.0)

Open the **Calibration** workspace tab, then **Guided calibration**. This is a read-only observation
workflow, not a motion wizard. It does not arm or move a physical robot, change
nominal raw ranges, establish mechanical limits, or enable physical sequencing.

### Record observations

1. Choose the robot model in Studio, then choose a joint in the notebook.
2. Enter a known/observed raw position and corresponding signed local angle (or
   gripper opening percentage). For a connected idle xArm1S, **Read device position**
   requests the existing six-servo position read and fills the chosen servo's raw
   value only. The angle must be entered by the observer. Physical LeArm does not
   provide servo feedback, so it requires manual raw entry; a commanded raw value
   is not proof of actual position.
3. For xArm1S with the confirmed original servo mapping, **Add confirmed neutral**
   records the owner's known all-500 reference (0° on rotational joints and 50%
   opening on the gripper). It is a reference, not a new device measurement.
4. Add additional already-observed pairs. Record signed local joint angles relative
   to the preceding link, not absolute angles relative to the floor. The viewer's
   coordinate convention is shown for each role; unwrap angles consistently.
   For the gripper, enter an observed opening percentage if known. Neither
   reaching physical end stops nor forcing any joint is needed for this workflow.
5. Review raw source, timestamp (for capture), and optional observation notes.
   Remove incorrect observations. Editing a captured raw value marks it as manual.

**Virtual practice:** connect a virtual model and use **Sample virtual state**.
It samples the idle virtual transport, including virtual LeArm, without sending a
protocol packet. For example, on the virtual xArm1S only, record base S6 at raw 500
with a practice observation of 0°, then use the existing virtual movement controls
to set S6 to 520. After the move finishes, sample again with a practice observation
of +5° (or −5° to practice reversing direction). These example angles are not
hardware measurements. Select **Virtual practice only** for the fit. Practice
samples are excluded from the manual/device/reference fit, and the notebook never
represents them as hardware feedback.

### Fit and apply

The fit uses at least two distinct raw positions for the current joint/servo mapping.
For three or more observations, it performs a linear least-squares fit in display
angle space. It displays the sign, scale (degrees per raw unit), fitted offset at
the configured raw center, sampled raw interval and root-mean-square residual.
For the gripper, 0–100% opening is mapped to the illustrative 0–48° jaw-angle scale,
and residual is reported in opening percentage points.

**Apply fit to display** changes only the selected role's display direction, scale,
and offset; it does not move the robot or change saved raw target values. The
existing raw center is retained. A small sampled span, unmeasured center, or noisy
observations can give a poor fit. Two samples alone cannot demonstrate accuracy,
and agreement within the sampled interval does not establish safe travel outside
it. Any manually entered angles and imported source labels are user-provided
observations, not authenticated measurements. Display settings may also be
adjusted directly under **Display calibration**.

### Measure geometry and share a profile

Enter the shoulder-to-elbow, elbow-to-wrist-pitch, and wrist-pitch-to-roll
center distances in millimetres, plus a common millimetres-per-display-unit scale.
**Apply measured lengths** converts the three measurements to viewer units; the
base, motor dimensions, jaws and other geometry remain schematic. These dimensions
do not change the robot protocol or establish collision clearance.

Each robot model has an independent observation notebook and display calibration.
**Export calibration** downloads a versioned JSON profile containing the active
display settings, recorded observations and measured lengths. The notebook and
active settings are independent; observations do not certify that a particular
fit has been applied. **Import calibration** validates the model and data and asks
before replacing that model's display settings and notebook. It does not replace
pose projects, change movement authorization, or send commands. Browser storage may
be cleared, so export a backup.

## Poses and sequences

Each robot model has its own pose library and sequence. A saved pose contains all six
raw target positions. A sequence references saved poses and specifies a duration in
milliseconds per step. Replacing a pose updates every step that references it.

**Load targets** and **Copy feedback to targets** only change the draft. **Capture feedback**
performs a new position read and saves it as a pose (xArm1S only). In full-range mode,
loading a pose or copying feedback changes only the draft and preserves arming. In bench
mode, loading or copying targets disarms the session first. A loaded pose still requires
selecting the desired servos and explicitly sending the targets.

Projects are saved to browser local storage by model. Export a JSON file to keep a backup
or transfer a project to another browser. Import validates the schema, model, servo IDs,
ranges, duration, and pose references before replacing the selected model's project.
Importing does not send commands and disarms any existing movement authorization.
Browser storage is tied to the origin, and may be cleared or unavailable.

## Physical hardware

The USB VID/PID are shared by xArm1S and LeArm. Select the model manually and verify the
device before arming. Start with read-only operations and disconnect any other application
using the controller.

Manual physical movement is enabled for **xArm1S / WebHID**. Studio starts
disarmed. Choose a physical motion range before arming:

| Mode | Positions | Servos per command | Duration |
| --- | --- | --- | --- |
| Full nominal range (Studio default) | 0–1000 raw units | One to six | 1–65535 ms |
| Bench test | ±20 raw units from arming baseline and fresh feedback | One | 1000–5000 ms |

The full nominal range removes the initial bench-test envelope and step restriction;
it does not establish collision-free or safe mechanical travel. The SDK's default
policy remains bench test, so the existing API Workbench workflow is unchanged.

1. Connect, verify the correct robot, and click **Arm movement**. This reads the
   six positions and initializes the draft targets to them. It sends no movement.
2. Select individual servos or **Select all**, enter targets, and set duration.
   The default duration after physical arming is 2000 ms. Sliders and editing do
   not send any motion. In full-range mode a saved pose can be loaded while armed.
3. Click **Send selected targets**. Selected targets are encoded in one command.
   The SDK reads positions before sending and again after duration + settling time.
   All selected servo positions are checked against the 5-unit readback tolerance.
4. To switch the range policy, disarm first. Disarming revokes future authorization
   and can prevent a pending write; it does not stop any movement already transmitted.

Physical arming and sending do not require additional confirmation checkboxes.
The SDK still rejects invalid IDs, duplicates, out-of-range raw values, invalid
durations, disarmed writes and unsupported transport/model combinations. A feedback
mismatch or transport fault revokes arming; there is no automatic retry. Physical
sequence playback, physical LeArm movement and physical WebSerial movement remain
disabled pending verification.

Use measured mechanical limits, clear the working volume, and keep physical power
control accessible. Nominal raw ranges and readback checks are not safety-rated
protections. See [robot safety](../../docs/protocol/safety.md).

## Tests

Node.js 22 or 24 is recommended:

```sh
npm --prefix apps/studio test
```

Tests cover project validation, model isolation, JSON round trips, sequencing and stopping,
motion authorization, 3D joint transforms, camera projection, source isolation, calibration
validation and persistence, observation fitting and provenance, measured-length conversion,
calibration profile import/export, simulator snapshot interpolation, rendering and browser-script
event wiring using mock DOM, canvas and transport objects. Real browser layout,
device permissions, and mechanical behavior require manual testing.

## Next development milestones

- Collect physical observations with the calibration notebook to verify joint direction, angle scale and measured geometry.
- Determine model-specific mechanical limits independently of display calibration.
- Hardware verification of additional movement commands before enabling physical
  sequence playback.
- Gamepad input, action groups, and Forth integration through the shared SDK.
