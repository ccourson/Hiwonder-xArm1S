import {
  getProfile, WebHIDTransport, WebSerialTransport, VirtualTransport,
  PHYSICAL_MOTION_POLICY as POLICY, VERSION as SDK_VERSION,
} from "../../../libraries/javascript/src/index.js";
import { StudioProject, defaultTargets, validateTargets, validateDuration, loadProjects, saveProjects } from "./project.js";
import { StudioSession, studioMotionMode, waitDuration, VERSION } from "./session.js";
import { mountViewer } from "./viewer/panel.js";
import { DiagnosticTrace } from "./diagnostics.js";
import { mountDiagnostics } from "./diagnostic-panel.js";

const $ = id => document.getElementById(id);
const text = (id, value) => { $(id).textContent = value; };
const el = (tag, className = "", content) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
};
const model = () => $("model").value;
const kind = () => $("transport").value;
const profile = () => getProfile(model());
let diagnosticPanel;
let diagnosticRefreshQueued = false;
const trace = new DiagnosticTrace({ onChange: () => {
  if (diagnosticRefreshQueued) return;
  diagnosticRefreshQueued = true;
  requestAnimationFrame(() => {
    diagnosticRefreshQueued = false;
    diagnosticPanel?.refresh();
  });
} });
const session = new StudioSession({ trace });
diagnosticPanel = mountDiagnostics({ trace, note: message => session.note(message) });
let storage;
try { storage = globalThis.localStorage; } catch { /* export still works */ }
const { projects, warning } = loadProjects(storage);
const project = () => projects[model()];
let targets = new Map(defaultTargets(model()).map(p => [p.id, p.position]));
let selected = new Set([1]);
let observed = new Map();
let feedbackTime = null;
let selectedPose = null;
let activeStep = null;
let working = false;
let priorState = "disconnected";
let jointRefs = new Map();
let editButtons = [];
const viewer = mountViewer({
  model,
  targets: () => [...targets].map(([id, position]) => ({id, position})),
  feedback: () => [...observed].map(([id, position]) => ({id, position})),
  feedbackKind: () => session.kind,
  virtualSnapshot: () => session.virtualSnapshot(),
  virtualAvailable: () => session.state === "connected" && session.motionMode === "virtual",
  captureMode: calibrationCaptureMode,
  captureRaw: captureCalibrationRaw,
  storage,
});

const panes = ["viewer", "calibration", "library", "diagnostics"];
function showPane(active) {
  for (const pane of panes) {
    $("pane-" + pane).hidden = pane !== active;
    $("tab-" + pane).setAttribute("aria-pressed", String(pane === active));
  }
  if (active === "viewer") viewer.refresh();
  if (active === "diagnostics") diagnosticPanel.refresh();
}
for (const pane of panes) $("tab-" + pane).addEventListener("click", () => showPane(pane));
showPane("viewer");

text("version", "v" + VERSION);
text("sdk-version", "v" + SDK_VERSION);
text("storage-status", warning || "Projects saved in this browser. Export a backup.");
// The guided calibration panel receives only these read-only operations.
function calibrationCaptureMode() {
  if (working || session.busy || session.state !== "connected") return null;
  if (session.kind === "virtual") return "virtual";
  return session.feedbackSupported ? "device" : null;
}
async function captureCalibrationRaw(id) {
  const mode = calibrationCaptureMode();
  if (!mode) throw new Error("Connect an idle virtual robot or a device with position feedback.");
  if (mode === "virtual") {
    const snapshot = session.virtualSnapshot();
    if (!snapshot || snapshot.moving) throw new Error("Wait until virtual motion has finished.");
    const position = snapshot.positions.find(p => p.id === id);
    if (!position) throw new Error("No virtual position for that servo.");
    return {raw:position.position,source:"virtual",capturedAt:new Date().toISOString()};
  }
  working = true; syncControls();
  try {
    const positions=await session.readPositions(); // existing read command only
    setFeedback(positions);
    const position=positions.find(p=>p.id===id);
    if (!position) throw new Error("No device position for that servo.");
    return {raw:position.position,source:"device",capturedAt:new Date().toISOString()};
  } finally { working=false; syncControls(); }
}
function message(value, error = false) {
  text("notice", value);
  $("notice").className = error ? "notice error" : "notice";
}
function physicalArmed() { return session.motionArmed && session.motionMode === "controlled"; }
function benchArmed() { return physicalArmed() && session.physicalMotionPolicy === "bench"; }
function bounds(id) {
  const [min, max] = profile().nominalRawPositionRanges[id];
  const baseline = benchArmed() ? session.baseline?.find(p => p.id === id)?.position : undefined;
  return baseline === undefined ? [min, max] :
    [Math.max(min, baseline - POLICY.maxFromArmPosition), Math.min(max, baseline + POLICY.maxFromArmPosition)];
}
function numeric(input) { return input.value.trim() === "" ? NaN : Number(input.value); }
function validTarget(id) {
  const v = targets.get(id);
  const [min, max] = bounds(id);
  return Number.isInteger(v) && v >= min && v <= max;
}
function records(all = true) {
  return validateTargets(model(), profile().servoIds.filter(id => all || selected.has(id))
    .map(id => ({ id, position: targets.get(id) })), { all });
}
function validDuration(input, physical = false) {
  const duration = numeric(input);
  return Number.isInteger(duration) && duration >= (physical ? POLICY.minDurationMs : 1) &&
    duration <= (physical ? POLICY.maxDurationMs : 65535);
}
function setTargets(positions) {
  targets = new Map(positions.map(p => [p.id, p.position]));
  for (const [id, refs] of jointRefs) refs.number.value = String(targets.get(id));
  syncControls();
}
function setFeedback(positions) {
  observed = new Map(positions.map(p => [p.id, p.position]));
  feedbackTime = new Date();
  syncJoints();
}
function clearFeedback() {
  observed.clear();
  feedbackTime = null;
  text("battery", "—");
  $("live-feedback").checked = false;
  syncJoints();
}
function renderJoints() {
  jointRefs = new Map();
  $("joints").replaceChildren();
  for (const id of profile().servoIds) {
    const card = el("article", "joint");
    const header = el("div", "joint-heading");
    const title = el("h3", "", "S" + id);
    const choose = el("input"); choose.type = "checkbox";
    choose.setAttribute("aria-label", "Select servo " + id + " for movement");
    const label = el("label", "check-label"); label.append(choose, el("span", "", "Move"));
    header.append(title, label);
    const readback = el("div", "joint-readback");
    const actual = el("strong", "", "—"); readback.append(el("span", "", "Feedback"), actual);
    const row = el("div", "target-row");
    const number = el("input"); number.type = "number"; number.step = "1";
    number.value = String(targets.get(id)); number.name = "target-" + id;
    number.setAttribute("aria-label", "Servo " + id + " target raw units");
    row.append(el("span", "", "Target (raw)"), number);
    const range = el("input", "target-range"); range.type = "range"; range.step = "1";
    range.setAttribute("aria-label", "Servo " + id + " target slider");
    const angle = el("p", "target-angle");
    angle.title = "Nominal raw scale, not the calibrated display angle";
    card.append(header, readback, row, range, angle);
    $("joints").append(card);
    jointRefs.set(id, { card, choose, actual, number, range, angle });
    choose.addEventListener("change", () => {
      if (working) return;
      if (choose.checked) {
        if (benchArmed()) selected.clear();
        selected.add(id);
      } else selected.delete(id);
      syncControls();
    });
    const update = event => {
      if (working) return;
      targets.set(id, numeric(event.target));
      if (event.target === range) number.value = range.value;
      syncControls();
    };
    number.addEventListener("input", update);
    range.addEventListener("input", update);
  }
  syncJoints();
}
function syncJoints() {
  for (const [id, refs] of jointRefs) {
    const [min, max] = bounds(id);
    refs.choose.checked = selected.has(id);
    refs.card.className = "joint" + (selected.has(id) ? " selected" : "");
    refs.choose.disabled = refs.number.disabled = refs.range.disabled = working;
    refs.number.min = refs.range.min = String(min);
    refs.number.max = refs.range.max = String(max);
    const valid = validTarget(id);
    refs.number.setAttribute("aria-invalid", String(!valid));
    if (valid) refs.range.value = String(targets.get(id));
    const position = observed.get(id);
    refs.actual.textContent = position === undefined ? "—" : String(position);
    refs.angle.textContent = model() === "xarm1s" && valid
      ? ((targets.get(id) - 500) / 4).toFixed(1) + "°"
      : min + "–" + max;
  }
  text("selection-count", selected.size + (selected.size === 1 ? " servo selected" : " servos selected"));
  text("feedback-source", profile().capabilities.servoPositionFeedback === "unsupported"
    ? "LeArm has no servo position feedback."
    : feedbackTime ? "Last " + (session.kind === "virtual" ? "virtual" : "device") + " feedback: " + feedbackTime.toLocaleTimeString()
      : "No position feedback yet.");
  viewer.refresh();
}
function syncControls() {
  const connected = session.state === "connected";
  const disconnected = session.state === "disconnected";
  const canRead = connected && session.feedbackSupported;
  const mode = connected ? session.motionMode : studioMotionMode(model(), kind());
  const controlled = mode === "controlled";
  const armed = connected && session.motionArmed;
  const bench = controlled && (physicalArmed() ? session.physicalMotionPolicy === "bench" : $("motion-policy").value === "bench");
  if (priorState !== session.state && session.state === "faulted") {
    clearFeedback();
    message((session.lastError?.message || "Connection fault") +
      " · Movement disarmed. Review/export Diagnostics; disconnect and reconnect before rearming.", true);
  }
  priorState = session.state;
  if (!connected) $("live-feedback").checked = false;
  $("connection-state").className = "state " + (working ? "working" : session.state);
  text("connection-text", working ? (session.playing ? "Playing" : "Working") :
    session.state.charAt(0).toUpperCase() + session.state.slice(1));
  $("model").disabled = $("transport").disabled = working || !disconnected;
  $("connect").disabled = working || !disconnected ||
    (kind() === "hid" && !WebHIDTransport.available) || (kind() === "serial" && !WebSerialTransport.available);
  $("disconnect").disabled = working || disconnected;
  $("read-battery").disabled = working || !connected;
  $("read-positions").disabled = $("live-feedback").disabled = working || !canRead;
  $("use-feedback").disabled = working || !canRead || observed.size !== profile().servoIds.length;
  $("reset-targets").disabled = working;
  $("select-all").disabled = working || benchArmed();
  $("select-none").disabled = working;
  text("motion-description", mode === "virtual" ? "Explicitly send selected targets to the virtual robot."
    : controlled ? (bench ? "Bench test: one servo per move, ±20 raw units, 1000–5000 ms." : "Manual xArm1S WebHID: select one or more servos, then send a coordinated move.")
      : "Physical movement is not enabled for this model and transport.");
  $("arm-state").className = "state " + (armed ? "armed" : "disconnected");
  text("arm-state", armed ? "Armed" : "Disarmed");
  text("baseline-info", physicalArmed()
    ? "Armed baseline · " + session.baseline.map(p => "S" + p.id + ": " + p.position).join(" · ")
    : controlled ? "Arm explicitly to capture position feedback. No movement is sent on arming." : "");
  $("duration").min = String(bench ? POLICY.minDurationMs : 1);
  $("duration").max = String(bench ? POLICY.maxDurationMs : 65535);
  $("duration").disabled = working;
  $("motion-policy-wrap").hidden = !controlled;
  $("motion-policy").disabled = working || armed;
  $("arm").disabled = working || !connected || armed || mode === "unsupported";
  $("disarm").disabled = !armed;
  $("send").disabled = working || !armed || !selected.size ||
    (bench && selected.size !== 1) ||
    ![...selected].every(validTarget) || !validDuration($("duration"), bench);
  const allValid = profile().servoIds.every(validTarget);
  const name = Boolean($("pose-name").value.trim());
  $("pose-name").disabled = working;
  $("save-pose").disabled = working || !allValid || !name;
  $("capture-pose").disabled = working || !canRead || !name;
  $("load-pose").disabled = $("delete-pose").disabled = working || !selectedPose;
  $("rename-pose").disabled = working || !selectedPose || !name;
  $("replace-pose").disabled = working || !selectedPose || !allValid;
  $("import").disabled = $("export").disabled = working;
  $("step-duration").disabled = working;
  $("add-step").disabled = working || !selectedPose || !validDuration($("step-duration"));
  $("play").disabled = working || !armed || mode !== "virtual" || project().steps.length === 0;
  $("stop").disabled = !session.playing;
  for (const [button, unavailable] of editButtons) button.disabled = working || unavailable;
  syncJoints();
}
async function perform(action) {
  if (working) return;
  working = true; syncControls();
  try { await action(); }
  catch (error) { message(error.message || String(error), true); }
  finally { working = false; syncControls(); }
}
function edit(action) {
  if (working) return;
  try { action(); }
  catch (error) { message(error.message || String(error), true); }
  syncControls();
}
function resetSequenceStatus() {
  activeStep = null;
  text("sequence-status", "Ready");
  $("sequence-progress").max = Math.max(project().steps.length, 1);
  $("sequence-progress").value = 0;
}
function persist() {
  resetSequenceStatus();
  text("storage-status", saveProjects(storage, projects)
    ? "Saved in this browser. Export a backup."
    : "Could not save locally. Export a backup before leaving.");
  renderProject();
}
function choosePose(id) {
  selectedPose = id;
  $("pose-name").value = project().getPose(id).name;
  renderProject();
}
function renderProject() {
  const poses = project().poses;
  const steps = project().steps;
  editButtons = [];
  text("pose-count", poses.length + (poses.length === 1 ? " saved pose" : " saved poses"));
  $("pose-list").replaceChildren();
  if (!poses.length) $("pose-list").append(el("p", "empty", "No poses yet."));
  for (const pose of poses) {
    const button = el("button", "pose-row" + (pose.id === selectedPose ? " selected" : ""));
    button.type = "button";
    button.setAttribute("aria-pressed", String(pose.id === selectedPose));
    button.append(el("strong", "", pose.name),
      el("small", "", pose.positions.map(p => p.position).join(" · ")));
    button.addEventListener("click", () => edit(() => choosePose(pose.id)));
    $("pose-list").append(button); editButtons.push([button, false]);
  }
  text("step-selected-pose", selectedPose ? "Selected pose: " + project().getPose(selectedPose).name : "No pose selected.");
  text("sequence-count", steps.length + (steps.length === 1 ? " step" : " steps") +
    (steps.length ? " · " + (steps.reduce((sum, s) => sum + s.durationMs, 0) / 1000).toFixed(2) + " s" : ""));
  $("sequence-list").replaceChildren();
  if (!steps.length) $("sequence-list").append(el("li", "empty", "Add a saved pose to begin."));
  for (const [index, step] of steps.entries()) {
    const row = el("li", "step-row" + (step.id === activeStep ? " active" : ""));
    const name = project().getPose(step.poseId).name;
    const duration = el("input"); duration.type = "number"; duration.min = "1"; duration.max = "65535";
    duration.step = "1"; duration.value = String(step.durationMs);
    duration.setAttribute("aria-label", "Duration in milliseconds for step " + (index + 1));
    duration.addEventListener("change", () => edit(() => {
      try { project().setStepDuration(step.id, numeric(duration)); persist(); }
      catch (error) { duration.value = String(step.durationMs); throw error; }
    }));
    const controls = el("div", "step-buttons");
    for (const [label, a11y, action, unavailable] of [
      ["↑", "Move step up", () => project().moveStep(step.id, -1), index === 0],
      ["↓", "Move step down", () => project().moveStep(step.id, 1), index === steps.length - 1],
      ["×", "Remove step", () => project().deleteStep(step.id), false],
    ]) {
      const button = el("button", "small", label); button.type = "button";
      button.setAttribute("aria-label", a11y + " " + (index + 1)); button.title = a11y;
      button.addEventListener("click", () => edit(() => { action(); persist(); }));
      controls.append(button); editButtons.push([button, unavailable]);
    }
    row.append(el("span", "step-index", String(index + 1)), el("span", "step-name", name), duration, controls);
    $("sequence-list").append(row); editButtons.push([duration, false]);
  }
  syncControls();
}
function revokeForTargetLoad() {
  if (benchArmed()) {
    session.disarmMotion();
    text("motion-result", "Physical movement disarmed before loading targets. Re-arm to capture a fresh baseline.");
  }
}
function savePose(positions) {
  const pose = project().addPose($("pose-name").value, positions);
  selectedPose = pose.id; $("pose-name").value = pose.name;
  persist(); message("Saved pose " + pose.name + ".");
}

$("model").addEventListener("change", () => {
  if (working || session.state !== "disconnected") return;
  selectedPose = activeStep = null;
  selected = new Set([1]);
  targets = new Map(defaultTargets(model()).map(p => [p.id, p.position]));
  $("pose-name").value = "";
  clearFeedback(); viewer.modelChanged(); resetSequenceStatus(); renderJoints(); renderProject();
});
$("transport").addEventListener("change", () => {
  syncControls();
  if (kind() === "hid" && !WebHIDTransport.available) message("WebHID unavailable. Use a supported browser and secure context.", true);
  else if (kind() === "serial" && !WebSerialTransport.available) message("WebSerial unavailable. Use a supported browser and secure context.", true);
  else message("Transport selected. Connect explicitly to use it.");
});
$("connect").addEventListener("click", () => perform(async () => {
  const selectedModel = model(), selectedKind = kind();
  const transport = selectedKind === "hid" ? await WebHIDTransport.request()
    : selectedKind === "serial" ? await WebSerialTransport.request() : new VirtualTransport(selectedModel);
  await session.connect({ model: selectedModel, kind: selectedKind, transport });
  clearFeedback(); viewer.connected();
  message("Connected. No movement was sent.");
}));
$("disconnect").addEventListener("click", () => perform(async () => {
  await session.disconnect(); clearFeedback();
  message("Disconnected.");
}));
$("read-battery").addEventListener("click", () => perform(async () => {
  const voltage = await session.readBattery();
  text("battery", voltage.toFixed(3) + " V");
  message("Supply voltage read.");
}));
$("read-positions").addEventListener("click", () => perform(async () => {
  setFeedback(await session.readPositions()); message("Position feedback updated.");
}));
$("use-feedback").addEventListener("click", () => edit(() => {
  if (observed.size !== profile().servoIds.length) return;
  revokeForTargetLoad();
  setTargets([...observed].map(([id, position]) => ({ id, position })));
  message("Feedback copied to draft targets. No movement was sent.");
}));
$("reset-targets").addEventListener("click", () => edit(() => {
  setTargets(physicalArmed() ? session.baseline : defaultTargets(model()));
}));
$("select-all").addEventListener("click", () => edit(() => {
  if (benchArmed()) return;
  selected = new Set(profile().servoIds);
}));
$("select-none").addEventListener("click", () => edit(() => { selected.clear(); }));
$("duration").addEventListener("input", syncControls);
for (const id of ["pose-name", "step-duration"]) $(id).addEventListener("input", syncControls);
$("motion-policy").addEventListener("change", syncControls);
$("arm").addEventListener("click", () => perform(async () => {
  const result = await session.armMotion({ physicalPolicy: $("motion-policy").value === "bench" ? "bench" : "full" });
  if (result.mode === "controlled") {
    if (result.physicalPolicy === "bench") selected = new Set([1]);
    $("duration").value = "2000";
    setFeedback(result.baseline); setTargets(result.baseline);
    message(result.physicalPolicy === "bench" ? "Physical baseline captured. Choose a single servo and send a small move." : "Physical baseline captured. Select servos, edit or load targets, then send explicitly.");
  } else message("Virtual movement armed.");
  text("motion-result", "Armed; no movement was sent.");
}));
$("disarm").addEventListener("click", () => {
  session.disarmMotion();
  text("motion-result", "Disarmed. This does not stop a previously sent command.");
  syncControls();
});
$("send").addEventListener("click", () => {
  if ($("send").disabled) return;
  const positions = records(false), durationMs = numeric($("duration"));
  return perform(async () => {
    text("motion-result", "Sending movement…");
    try {
      const result = await session.move(positions, durationMs);
      if (result.mode === "controlled") {
        setFeedback(result.observedPositions);
        const summary = result.targets.map(p => "S" + p.id + ": " + p.position + " → " + observed.get(p.id)).join(" · ");
        text("motion-result", summary +
          " · " + (result.withinTolerance ? "within tolerance" : "outside tolerance") +
          " · " + (result.motionArmed ? "armed" : "disarmed"));
      } else {
        viewer.refresh(); // sample actual virtual motion; no extra protocol reads
        await waitDuration(durationMs, new AbortController().signal);
        viewer.refresh();
        if (session.feedbackSupported) setFeedback(await session.readPositions());
        text("motion-result", "Virtual movement sent and duration elapsed." +
          (session.feedbackSupported ? " Feedback updated." : " Feedback unavailable for LeArm."));
      }
      message(result.mode === "controlled" && !result.motionArmed ? "Readback requires review. Movement disarmed." : "Movement operation completed.", result.mode === "controlled" && !result.motionArmed);
    } catch (error) {
      text("motion-result", "Movement operation failed. Review the error and robot state; no automatic retry.");
      throw error;
    }
  });
});
$("save-pose").addEventListener("click", () => edit(() => savePose(records())));
$("capture-pose").addEventListener("click", () => perform(async () => {
  const positions = await session.readPositions(); setFeedback(positions); savePose(positions);
}));
$("load-pose").addEventListener("click", () => edit(() => {
  const pose = project().getPose(selectedPose); revokeForTargetLoad(); setTargets(pose.positions);
  message("Loaded " + pose.name + " into draft targets. No movement was sent.");
}));
$("rename-pose").addEventListener("click", () => edit(() => {
  project().renamePose(selectedPose, $("pose-name").value); persist();
}));
$("replace-pose").addEventListener("click", () => edit(() => {
  if (!globalThis.confirm("Replace this pose with the current targets? Sequence steps referencing it will also change.")) return;
  project().replacePose(selectedPose, records()); persist();
}));
$("delete-pose").addEventListener("click", () => edit(() => {
  if (!globalThis.confirm("Delete the selected pose?")) return;
  project().deletePose(selectedPose); selectedPose = null; $("pose-name").value = ""; persist();
}));
$("add-step").addEventListener("click", () => edit(() => {
  project().addStep(selectedPose, numeric($("step-duration"))); persist();
}));
$("export").addEventListener("click", () => edit(() => {
  const blob = new Blob([JSON.stringify(project().export(), null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = el("a"); link.href = url; link.download = "xarm-studio-" + model() + ".json";
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}));
$("import").addEventListener("click", () => { $("project-file").value = ""; $("project-file").click(); });
$("project-file").addEventListener("change", () => perform(async () => {
  const file = $("project-file").files?.[0]; if (!file) return;
  if (file.size > 2 * 1024 * 1024) throw new Error("Project file exceeds 2 MiB.");
  const imported = StudioProject.import(JSON.parse(await file.text()), model());
  if (!globalThis.confirm("Replace this model's saved poses and sequence with the imported project?")) return;
  session.disarmMotion();
  projects[model()] = imported; selectedPose = activeStep = null; $("pose-name").value = "";
  persist(); message("Project imported. No movement was sent.");
}));
$("play").addEventListener("click", () => perform(async () => {
  const frames = project().playback();
  $("sequence-progress").max = Math.max(frames.length, 1);
  $("sequence-progress").value = 0;
  try {
    const result = await session.playSequence(frames, { onStep({ index, total, frame, phase, observed: feedback }) {
      activeStep = frame.id;
      if (phase === "start") {
        setTargets(frame.positions);
        text("sequence-status", "Step " + (index + 1) + "/" + total + " · " + frame.name);
      } else {
        if (feedback) setFeedback(feedback);
        $("sequence-progress").value = index + 1;
      }
      renderProject();
    } });
    text("sequence-status", (result.stopped ? "Stopped" : "Completed") + " · " + result.completed + "/" + frames.length);
    message("Virtual playback " + (result.stopped ? "stopped" : "completed") + ". Movement disarmed.");
  } catch (error) { text("sequence-status", "Playback failed"); throw error; }
  finally { activeStep = null; renderProject(); }
}));
$("stop").addEventListener("click", () => {
  if (session.stopPlayback()) {
    text("sequence-status", "Stopping…");
    $("stop").disabled = true;
  }
});
setInterval(() => {
  if (working || session.busy) return;
  syncControls();
  if ($("live-feedback").checked && session.state === "connected" && session.feedbackSupported) {
    // Do not queue reads during movements or playback.
    void perform(async () => {
      try { setFeedback(await session.readPositions()); }
      catch (error) { $("live-feedback").checked = false; throw error; }
    });
  }
}, 1500);
renderJoints();
resetSequenceStatus();
renderProject();
