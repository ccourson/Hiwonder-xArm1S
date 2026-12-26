import {
  getProfile, WebHIDTransport, WebSerialTransport, VirtualTransport, VERSION as SDK_VERSION,
} from "../../../libraries/javascript/src/index.js";
import {
  COMMANDS, VERSION, commandByKey, commandAvailability, defaultParameters,
  commandHex, commandName, hex, hexByte, inspectPacket, PacketTrace, WorkbenchSession,
  movementMode, PHYSICAL_MOTION_POLICY as MOTION,
} from "./workbench.js";

const $ = id => document.getElementById(id);
const el = (tag, className = "", text = null) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== null) element.textContent = text;
  return element;
};
const text = (id, value) => { $(id).textContent = value; };
const model = () => $("model").value;
const mode = () => $("transport").value;
const transportNames = { virtual: "Virtual", hid: "WebHID", serial: "WebSerial", offline: "Offline" };

let selectedKey = "battery";
let selectedSequence = null;
let traceRows = [];
let commandButtons = [];
let parameterReader = () => ({});
let busy = false;
let lastState = "disconnected";
let moveRefs = [];
let moveDuration = null;
let lastMotionArmed = false;

const trace = new PacketTrace({ onChange(entry) {
  selectedSequence = entry?.sequence ?? null;
  renderTrace();
  // Receive callbacks run before the SDK completes its state update.
  queueMicrotask(syncControls);
} });
const session = new WorkbenchSession(trace);

text("version", "v" + VERSION);
text("sdk-version", "v" + SDK_VERSION);
text("availability", [
  "Secure context: " + (globalThis.isSecureContext ? "yes" : "no"),
  "WebHID: " + (WebHIDTransport.available ? "available" : "unavailable"),
  "WebSerial: " + (WebSerialTransport.available ? "available" : "unavailable"),
].join("  ·  "));

function setMessage(message = "", isError = false) {
  text("message", message);
  $("message").className = isError ? "message error" : "message";
}

function emptyResult(message = "Run a read or build a packet to see its result.") {
  $("result").replaceChildren(el("p", "empty", message));
  text("result-source", "");
}

function renderCommandList() {
  const list = $("command-list");
  list.replaceChildren();
  commandButtons = [];
  for (const [group, commands] of [
    ["Read operations", COMMANDS.filter(command => command.mode === "read")],
    ["Movement", COMMANDS.filter(command => command.key === "move")],
    ["Packet builder", COMMANDS.filter(command => command.mode === "preview" && command.key !== "move")],
  ]) {
    list.append(el("p", "command-group", group));
    for (const command of commands) {
      const availability = commandAvailability(command.key, model());
      const button = el("button", "command-option " + availability.mode);
      button.type = "button";
      button.setAttribute("aria-pressed", String(command.key === selectedKey));
      button.append(el("span", "cmd-id", commandHex(command.id)));
      const label = el("span", "", command.label);
      if (availability.mode === "unsupported") label.append(el("small", "", "Unavailable on LeArm"));
      button.append(label);
      button.addEventListener("click", () => selectCommand(command.key));
      list.append(button);
      commandButtons.push({ key: command.key, button });
    }
  }
}

function selectCommand(key) {
  if (busy) return;
  if (selectedKey === "move" && key !== "move") {
    session.disarmMotion();
    $("arm-confirm").checked = $("send-confirm").checked = false;
  }
  selectedKey = key;
  for (const { key: item, button } of commandButtons) button.setAttribute("aria-pressed", String(key === item));
  renderCommand();
}

function numberField(labelText, name, value, min, max) {
  const label = el("label", "number-label", labelText);
  const input = el("input");
  input.type = "number";
  input.name = name;
  input.required = true;
  input.min = String(min);
  input.max = String(max);
  input.step = "1";
  input.value = String(value);
  label.append(input);
  return { label, input };
}

function checkbox(labelText, checked) {
  const label = el("label", "check-tile");
  const input = el("input");
  input.type = "checkbox";
  input.checked = checked;
  label.append(input, el("span", "", labelText));
  return { label, input };
}

function renderParameters(key, availability) {
  const container = $("parameter-fields");
  container.replaceChildren();
  parameterReader = () => ({});
  moveRefs = [];
  moveDuration = null;
  if (availability.mode === "unsupported") {
    container.append(el("p", "empty", availability.reason));
    return;
  }
  const profile = getProfile(model());
  const defaults = defaultParameters(key, model());
  if (key === "positions" || key === "off") {
    const grid = el("div", "check-grid");
    const refs = profile.servoIds.map(id => {
      const { label, input } = checkbox("Servo " + id, defaults.ids.includes(id));
      grid.append(label);
      return { id, input };
    });
    container.append(grid);
    parameterReader = () => ({ ids: refs.filter(ref => ref.input.checked).map(ref => ref.id) });
  } else if (key === "move") {
    const duration = numberField("Duration (ms)", "duration", defaults.durationMs, 0, 65535);
    moveDuration = duration.input;
    duration.input.addEventListener("input", resetSendConfirmation);
    container.append(duration.label);
    const grid = el("div", "servo-grid");
    const refs = profile.servoIds.map(id => {
      const [min, max] = profile.nominalRawPositionRanges[id];
      const servo = checkbox("Servo " + id, defaults.positions.some(position => position.id === id));
      const pos = numberField("Raw position", "servo-" + id, Math.round((min + max) / 2), min, max);
      // The label is explicit and uses a unique accessible name per servo.
      pos.input.setAttribute("aria-label", "Servo " + id + " raw position");
      pos.input.disabled = !servo.input.checked;
      servo.input.addEventListener("change", () => {
        if (session.motionMode === "controlled" && session.motionArmed && servo.input.checked) {
          for (const ref of moveRefs) {
            if (ref.id !== id) { ref.enabled.checked = false; ref.position.disabled = true; }
          }
        }
        pos.input.disabled = !servo.input.checked;
        resetSendConfirmation();
      });
      pos.input.addEventListener("input", resetSendConfirmation);
      const row = el("div", "servo-row");
      const number = el("div", "servo-number");
      const range = el("small", "", "Nominal range: " + min + "–" + max);
      number.append(pos.label, range);
      row.append(servo.label, number);
      grid.append(row);
      return { id, enabled: servo.input, position: pos.input, range, min, max };
    });
    moveRefs = refs;
    container.append(grid);
    parameterReader = () => ({
      durationMs: Number(duration.input.value),
      positions: refs.filter(ref => ref.enabled.checked).map(ref => ({
        id: ref.id, position: Number(ref.position.value),
      })),
    });
    applyMotionConstraints(true);
  } else if (key === "run" || key === "speed") {
    const group = numberField("Action group (u8)", "group", defaults.group, 0, 255);
    const field = key === "run" ? "repetitions" : "percent";
    const amount = numberField(key === "run" ? "Repetitions (u16)" : "Percent (u16)", field,
      defaults[field], 0, 65535);
    const grid = el("div", "field-grid");
    grid.append(group.label, amount.label);
    container.append(grid);
    container.append(el("p", "empty", "Wire field ranges only; firmware-accepted values remain unverified."));
    parameterReader = () => ({ group: Number(group.input.value), [field]: Number(amount.input.value) });
  } else {
    container.append(el("p", "empty", "No parameters required."));
  }
}

function renderCommand() {
  $("send-confirm").checked = false;
  const command = commandByKey(selectedKey);
  const availability = commandAvailability(selectedKey, model());
  text("command-code", commandHex(command.id));
  text("command-title", command.label);
  text("command-description", command.description);
  text("request-format", command.request);
  text("response-format", command.response);
  text("command-mode", selectedKey === "move" ? "Controlled movement" :
    { read: "Read only", preview: "Encode only", unsupported: "Unsupported" }[availability.mode]);
  $("command-mode").className = "mode-tag " + availability.mode;
  text("command-note", availability.reason);
  $("command-note").className = "notice " + availability.mode;
  renderParameters(selectedKey, availability);
  emptyResult();
  setMessage();
  syncControls();
}

function transportAvailable() {
  if (mode() === "virtual") return true;
  return Boolean(globalThis.isSecureContext) && (mode() === "hid"
    ? WebHIDTransport.available : WebSerialTransport.available);
}

function resetSendConfirmation() {
  $("send-confirm").checked = false;
  syncMotionControls();
}

function applyMotionConstraints(resetTargets = false) {
  if (!moveDuration) return;
  const baseline = session.motionArmed && session.motionMode === "controlled"
    ? new Map(session.motionBaseline.map(({ id, position }) => [id, position])) : null;
  moveDuration.min = String(baseline ? MOTION.minDurationMs : session.motionArmed ? 1 : 0);
  moveDuration.max = String(baseline ? MOTION.maxDurationMs : 65535);
  if (baseline && resetTargets) moveDuration.value = "2000";
  if (session.motionArmed && !baseline && Number(moveDuration.value) < 1) moveDuration.value = "1000";
  for (const ref of moveRefs) {
    const base = baseline?.get(ref.id);
    const min = base === undefined ? ref.min : Math.max(ref.min, base - MOTION.maxFromArmPosition);
    const max = base === undefined ? ref.max : Math.min(ref.max, base + MOTION.maxFromArmPosition);
    ref.position.min = String(min);
    ref.position.max = String(max);
    ref.range.textContent = (baseline ? "Armed envelope: " : "Nominal range: ") + min + "–" + max;
    if (baseline && resetTargets) {
      ref.position.value = String(base);
      ref.enabled.checked = ref.id === moveRefs[0].id;
    }
    ref.position.disabled = !ref.enabled.checked;
  }
}

function syncMotionControls() {
  const visible = selectedKey === "move";
  const armed = session.motionArmed;
  const connected = session.state === "connected";
  const support = connected ? session.motionMode : movementMode(model(), mode());
  const physical = support === "controlled";
  $("movement-controls").hidden = !visible;
  if (visible && lastMotionArmed !== armed) {
    applyMotionConstraints(armed);
    $("arm-confirm").checked = $("send-confirm").checked = false;
  }
  lastMotionArmed = armed;
  if (!visible) return;
  text("arm-state", armed ? "Armed" : "Disarmed");
  $("arm-state").className = "mode-tag " + (armed ? "preview" : "");
  text("motion-note", support === "unsupported"
    ? "Live movement is unavailable for this model/transport. Build an offline packet instead."
    : physical
      ? "Experimental xArm1S WebHID only: one servo, at most ±20 raw units from the arming position and fresh feedback, 1000–5000 ms. These software restrictions do not guarantee safe physical travel."
      : "Virtual movement supports one or more servos. Positions change over the requested duration; no physics or mechanical limits are simulated.");
  const baseline = armed ? session.motionBaseline : null;
  text("baseline-note", baseline
    ? "Armed baseline: " + baseline.map(({ id, position }) => id + "=" + position).join(" · ")
    : "");
  $("arm-confirm-label").hidden = !physical || armed;
  $("arm-confirm").disabled = busy || !connected || armed;
  $("arm-motion").disabled = busy || !connected || armed || support === "unsupported" ||
    (physical && !$("arm-confirm").checked);
  $("disarm-motion").disabled = busy || !armed;
  $("send-confirm-label").hidden = !physical || !armed;
  $("send-confirm").disabled = busy || !connected || !armed || !physical;
  $("send-move").disabled = busy || !connected || !armed || support === "unsupported" ||
    (physical && !$("send-confirm").checked);
  text("send-move", physical ? "Send physical movement" : "Send virtual movement");
  $("send-move").className = physical ? "physical-send" : "primary virtual-send";
}

function syncControls() {
  const state = session.state;
  const disconnected = state === "disconnected";
  const availability = commandAvailability(selectedKey, model());
  $("state").className = "state " + (busy ? "working" : state);
  text("state-text", busy ? "Working…" : state.charAt(0).toUpperCase() + state.slice(1));
  $("model").disabled = $("transport").disabled = busy || !disconnected;
  $("connect").disabled = busy || !disconnected || !transportAvailable();
  $("disconnect").disabled = busy || disconnected || state === "connecting" || state === "disconnecting";
  $("parameters").disabled = busy || availability.mode === "unsupported";
  $("run").hidden = availability.mode !== "read";
  $("run").disabled = busy || state !== "connected" || availability.mode !== "read";
  $("preview").hidden = availability.mode === "unsupported";
  $("preview").disabled = busy || availability.mode === "unsupported";
  text("preview", availability.mode === "preview" ? "Build packet" : "Preview request");
  $("preview").className = availability.mode === "preview" ? "primary" : "";
  for (const { button } of commandButtons) button.disabled = busy;
  syncMotionControls();
  if (!busy && state === "faulted" && lastState !== "faulted") {
    emptyResult("Connection fault. Disconnect before reconnecting.");
    setMessage(session.lastError?.message ?? "Connection fault.", true);
  }
  if (!busy && disconnected && !transportAvailable()) {
    setMessage("Selected browser transport is unavailable. Use a secure context or the virtual robot.", true);
  }
  if (!busy) lastState = state;
}

function numericResult(value, unit, detail) {
  const result = el("div", "result-value", value);
  result.append(el("small", "", unit));
  $("result").replaceChildren(result, el("p", "empty", detail));
}

function table(headers, rows) {
  const table = el("table");
  const head = el("thead");
  const headRow = el("tr");
  for (const header of headers) {
    const cell = el("th", "", header);
    cell.scope = "col";
    headRow.append(cell);
  }
  head.append(headRow);
  const body = el("tbody");
  for (const row of rows) {
    const tr = el("tr");
    for (const item of row) {
      const data = typeof item === "object" ? item : { value: item };
      tr.append(el("td", data.className ?? "", String(data.value)));
    }
    body.append(tr);
  }
  table.append(head, body);
  return table;
}

function showReading(result) {
  text("result-source", session.kind === "virtual" ? "Simulated" : "Hardware");
  if (result.type === "battery") {
    numericResult(result.volts.toFixed(3), "V", result.millivolts + " mV");
  } else {
    $("result").replaceChildren(table(["Servo ID", "Raw position"],
      result.positions.map(position => [position.id, position.position])));
  }
}

function showMotionResult(result) {
  text("result-source", result.mode === "virtual" ? "Virtual motion" : "Hardware readback");
  const observed = new Map((result.observedPositions ?? []).map(({ id, position }) => [id, position]));
  const headers = result.observedPositions ? ["Servo", "Target", "Readback"] : ["Servo", "Target"];
  const rows = result.targets.map(({ id, position }) => result.observedPositions
    ? [id, position, observed.get(id)] : [id, position]);
  const note = result.mode === "virtual"
    ? "Virtual packet accepted. Read positions after the requested duration (xArm1S only)."
    : result.withinTolerance && result.motionArmed
      ? "Host write completed; readback within the 5-unit test tolerance. Not a motion-completion acknowledgement."
      : "Host write completed; inspect readback. Movement authorization was revoked.";
  $("result").replaceChildren(table(headers, rows), el("p", "empty", note));
}

function showPreview(entry) {
  text("result-source", "Offline preview");
  $("result").replaceChildren(el("pre", "result-code", hex(entry.bytes)),
    el("p", "empty", entry.bytes.length + " logical bytes · not transmitted"));
}

function traceSummary(entry) {
  if (entry.bytes) return hex(entry.bytes);
  return entry.message || entry.direction;
}

function selectTrace(sequence) {
  selectedSequence = sequence;
  for (const row of traceRows) row.button.setAttribute("aria-pressed", String(row.sequence === sequence));
  renderInspector();
}

function renderTrace() {
  const list = $("trace-list");
  const entries = trace.entries;
  list.replaceChildren();
  traceRows = [];
  text("trace-count", entries.length + (entries.length === 1 ? " entry" : " entries"));
  $("clear").disabled = $("export").disabled = entries.length === 0;
  if (!entries.length) {
    list.append(el("p", "empty trace-empty", "No packets yet."));
    renderInspector();
    return;
  }
  for (const entry of entries) {
    const button = el("button", "trace-row");
    button.type = "button";
    button.setAttribute("aria-pressed", String(entry.sequence === selectedSequence));
    button.setAttribute("aria-label", `${entry.direction}: ${traceSummary(entry)}`);
    button.append(el("span", "trace-time", entry.timestamp.slice(11, 19)),
      el("span", "direction " + entry.direction.toLowerCase(), entry.direction),
      el("span", entry.bytes ? "trace-packet" : "trace-event", traceSummary(entry)));
    button.addEventListener("click", () => selectTrace(entry.sequence));
    list.append(button);
    traceRows.push({ sequence: entry.sequence, button });
  }
  list.scrollTop = list.scrollHeight;
  renderInspector();
}

function selectedEntry() {
  return trace.entries.find(entry => entry.sequence === selectedSequence);
}

function renderInspector() {
  const entry = selectedEntry();
  $("hex-bytes").replaceChildren();
  $("packet-fields").replaceChildren();
  $("inspector-detail").replaceChildren();
  text("inspector-message", "");
  $("copy").disabled = !entry?.bytes;
  if (!entry) {
    text("inspector-meta", "Select a trace entry.");
    return;
  }
  const meta = [entry.direction, entry.model, transportNames[entry.transport] ?? entry.transport,
    entry.command === null ? null : commandHex(entry.command) + " " + commandName(entry.command)]
    .filter(Boolean).join(" · ");
  text("inspector-meta", meta);
  if (!entry.bytes) {
    $("inspector-detail").append(el("p", "", entry.message));
    return;
  }
  let decoded;
  try { decoded = inspectPacket(entry.bytes, entry.direction); } catch (error) {
    $("inspector-detail").append(el("p", "", "Malformed logical packet: " + error.message));
  }
  for (let i = 0; i < entry.bytes.length; i++) {
    const field = decoded?.fields.find(field => i >= field.offset && i < field.offset + field.bytes.length);
    const byte = el("span", "byte " + (field?.kind ?? "payload"), hexByte(entry.bytes[i]));
    byte.title = `Offset ${i}${field ? " · " + field.label : ""}`;
    $("hex-bytes").append(byte);
  }
  if (decoded) {
    $("inspector-detail").append(el("p", "muted",
      decoded.length + " frame bytes · " + decoded.payloadLength + " payload bytes"));
    $("packet-fields").append(table(["Offset", "Field", "Hex", "Interpretation"],
      decoded.fields.map(field => [
        field.offset, field.label, { value: hex(field.bytes), className: "mono" }, field.value,
      ])));
  }
  if (entry.message) text("inspector-message", entry.message);
}

function reportError(error, context) {
  const message = error?.code ? error.code + ": " + error.message : String(error?.message ?? error);
  setMessage(message, true);
  trace.add({ direction: "ERROR", model: model(), transport: context, message });
}

async function perform(action, context = mode()) {
  if (busy) return;
  busy = true;
  setMessage();
  syncControls();
  try { await action(); }
  catch (error) { reportError(error, context); }
  finally { busy = false; syncControls(); }
}

function parameters() {
  if (!$("command-form").reportValidity()) return null;
  const params = parameterReader();
  if (params.ids?.length === 0 || params.positions?.length === 0) {
    emptyResult("No servo selected.");
    setMessage("Select at least one servo.", true);
    return null;
  }
  return params;
}

$("command-form").addEventListener("submit", event => event.preventDefault());
$("connect").addEventListener("click", () => perform(async () => {
  emptyResult("Connected readings will appear here.");
  const selectedModel = model();
  const kind = mode();
  const transport = kind === "hid" ? await WebHIDTransport.request()
    : kind === "serial" ? await WebSerialTransport.request() : new VirtualTransport(selectedModel);
  await session.connect({ model: selectedModel, transport, kind });
  setMessage("Connected. No command has been transmitted.");
}));
$("disconnect").addEventListener("click", () => perform(async () => {
  await session.disconnect();
  emptyResult("Disconnected. Previous packets remain in the trace.");
  setMessage("Disconnected.");
}));
$("run").addEventListener("click", () => {
  const params = parameters();
  if (params === null) return;
  const key = selectedKey;
  return perform(async () => {
    emptyResult("Waiting for response…");
    try {
      const result = await session.read(key, params);
      showReading(result);
      setMessage("Read completed.");
    } catch (error) {
      emptyResult("No valid reading returned.");
      throw error;
    }
  });
});
$("preview").addEventListener("click", () => {
  const params = parameters();
  if (params === null) return;
  return perform(async () => {
    const entry = session.preview(selectedKey, model(), params);
    showPreview(entry);
    setMessage("Packet encoded locally. Nothing was sent.");
  }, "offline");
});
$("arm-confirm").addEventListener("change", syncMotionControls);
$("send-confirm").addEventListener("change", syncMotionControls);
$("arm-motion").addEventListener("click", () => perform(async () => {
  const result = await session.armMotion({ confirmPhysical: $("arm-confirm").checked });
  applyMotionConstraints(true);
  setMessage(result.mode === "controlled"
    ? "Baseline captured. Choose one servo and adjust its target slightly; no movement was sent."
    : "Virtual movement armed. Choose target positions and send explicitly.");
}));
$("disarm-motion").addEventListener("click", () => {
  session.disarmMotion();
  $("arm-confirm").checked = $("send-confirm").checked = false;
  applyMotionConstraints(false);
  setMessage("Movement disarmed. This does not stop prior commands.");
  syncControls();
});
$("send-move").addEventListener("click", () => {
  if (!session.motionArmed) return;
  if (session.motionMode === "controlled" && !$("send-confirm").checked) return;
  const params = parameters();
  if (params === null) return;
  $("send-confirm").checked = false;
  return perform(async () => {
    emptyResult("Sending movement…");
    try {
      const result = await session.move(params);
      showMotionResult(result);
      setMessage(result.mode === "virtual" ? "Virtual movement command sent." :
        result.motionArmed ? "Physical command sent and readback received." :
          "Readback requires review. Movement disarmed.", result.mode === "controlled" && !result.motionArmed);
    } catch (error) {
      emptyResult("Movement did not return a confirmed result. Review the trace; do not retry an uncertain command.");
      throw error;
    }
  });
});
$("model").addEventListener("change", () => {
  renderCommandList();
  renderCommand();
});
$("transport").addEventListener("change", () => {
  setMessage();
  syncControls();
});
$("clear").addEventListener("click", () => trace.clear());
$("copy").addEventListener("click", async () => {
  const entry = selectedEntry();
  if (!entry?.bytes) return;
  try {
    await navigator.clipboard.writeText(hex(entry.bytes));
    text("inspector-message", "Hex copied.");
  } catch {
    text("inspector-message", "Clipboard unavailable. Select the hex text in the trace row to copy manually.");
  }
});
$("export").addEventListener("click", () => {
  const file = new Blob([JSON.stringify(trace.export(), null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = el("a");
  link.href = url;
  link.download = "xarm-api-trace-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

renderCommandList();
renderCommand();
renderTrace();
