import {
  Controller, XArmError, getProfile, protocol, motionAvailability, PHYSICAL_MOTION_POLICY,
} from "../../../libraries/javascript/src/index.js";

// Live reads and explicitly armed movement are separate from offline encoding.
export const COMMANDS = Object.freeze([
  { key: "battery", id: 0x0f, label: "Battery voltage", mode: "read",
    description: "Read the controller's supply voltage. The response contains a 16-bit little-endian millivolt value.",
    request: "No payload", response: "Millivolts (u16)" },
  { key: "positions", id: 0x15, label: "Servo positions", mode: "read",
    description: "Read the raw position of selected servos. The xArm1S returns a record for each requested ID; LeArm has no position feedback.",
    request: "Count, servo IDs", response: "Count, repeated ID + position (u16)" },
  { key: "move", id: 0x03, label: "Move servos", mode: "preview",
    description: "Build a servo movement packet using the selected model’s nominal raw ranges. Virtual movement and constrained, explicitly armed xArm1S WebHID tests are available.",
    request: "Count, duration (u16), repeated ID + position (u16)", response: "Not established" },
  { key: "off", id: 0x14, label: "Release servo torque", mode: "preview",
    description: "Build a torque-release packet for selected servo IDs. Releasing torque can allow an arm to fall; this packet is never transmitted here.",
    request: "Count, servo IDs", response: "Not established" },
  { key: "run", id: 0x06, label: "Run action group", mode: "preview",
    description: "Build a stored action-group run packet. The group and repetition fields are based on the Arduino implementation.",
    request: "Group, repetitions (u16)", response: "Event payload not established" },
  { key: "stop", id: 0x07, label: "Stop action group", mode: "preview",
    description: "Build the action-group stop packet. This is not a safety-rated emergency stop.",
    request: "No payload", response: "Event payload not established" },
  { key: "speed", id: 0x0b, label: "Set action-group speed", mode: "preview",
    description: "Build the action-group speed packet. Firmware-specific supported percentages and group numbers remain unverified.",
    request: "Group, percent (u16)", response: "Not established" },
].map(Object.freeze));

export const VERSION = "0.2.0";
export { PHYSICAL_MOTION_POLICY };
export function movementMode(model, kind) {
  return motionAvailability(model, kind === "hid" ? "webhid" : kind);
}

function require(condition, code, message) {
  if (!condition) throw new XArmError(code, message);
}

export function commandByKey(key) {
  const command = COMMANDS.find(item => item.key === key);
  require(command, "unknown-command", "Unknown command.");
  return command;
}

export function commandAvailability(key, model) {
  const profile = getProfile(model);
  const command = commandByKey(key);
  if (key === "positions" && profile.capabilities.servoPositionFeedback === "unsupported") {
    return { mode: "unsupported", reason: "LeArm does not provide position feedback." };
  }
  if (key === "move") {
    return { mode: "preview", reason: "Preview is always offline. Eligible connected robots may also be explicitly armed for movement below." };
  }
  if (command.mode === "preview") {
    const cap = key === "move" ? "servoMove" : key === "off" ? "servoTorqueRelease" : "actionGroups";
    return { mode: "preview", reason: profile.capabilities[cap] === "unverified"
      ? "Model compatibility unverified. Build a packet only; it will not be transmitted."
      : "Encode only. The packet will not be transmitted." };
  }
  return { mode: "read", reason: key === "positions"
    ? "All six positions were read successfully from a physical xArm1S via WebHID. Physical WebSerial verification is pending."
    : "WebHID battery reads have been verified on both physical robot models." };
}

export function defaultParameters(key, model) {
  const profile = getProfile(model);
  switch (key) {
    case "positions": return { ids: [profile.servoIds[0]] };
    case "off": return { ids: [...profile.servoIds] };
    case "move": {
      const id = profile.servoIds[0];
      const [min, max] = profile.nominalRawPositionRanges[id];
      return { durationMs: 1000, positions: [{ id, position: Math.round((min + max) / 2) }] };
    }
    case "run": return { group: 1, repetitions: 1 };
    case "speed": return { group: 1, percent: 100 };
    default: return {};
  }
}

export function buildPacket(key, model, parameters = {}) {
  getProfile(model);
  const availability = commandAvailability(key, model);
  require(availability.mode !== "unsupported", "unsupported-command", availability.reason);
  switch (key) {
    case "battery": return protocol.encodeBatteryRequest();
    case "positions": return protocol.encodePositionRequest(parameters.ids, model);
    case "move": return protocol.encodeMoveRequest(parameters.positions, parameters.durationMs, model);
    case "off": return protocol.encodeServoOffRequest(parameters.ids, model);
    case "run": return protocol.encodeActionRunRequest(parameters.group, parameters.repetitions);
    case "stop": return protocol.encodeActionStopRequest();
    case "speed": return protocol.encodeActionSpeedRequest(parameters.group, parameters.percent);
    default: throw new XArmError("unknown-command");
  }
}

export function hexByte(byte) {
  return byte.toString(16).toUpperCase().padStart(2, "0");
}
export function hex(packet) {
  return Array.from(protocol.asBytes(packet), hexByte).join(" ");
}
export function commandHex(id) {
  return "0x" + hexByte(id);
}
export function commandName(id) {
  return COMMANDS.find(c => c.id === id)?.label ??
    (id === protocol.COMMAND.ACTION_GROUP_END ? "Action group ended" : "Unknown command");
}
const u16 = (data, offset) => data[offset] | (data[offset + 1] << 8);

/** Inspect declared logical packet fields. Do not infer unspecified firmware behavior. */
export function inspectPacket(packet, direction = "PREVIEW") {
  const { command, payload, packet: frame } = protocol.decodeFrame(packet);
  const fields = [];
  const field = (label, offset, count, value, kind = "payload") => {
    fields.push({ label, offset, bytes: Array.from(frame.slice(offset, offset + count)), value, kind });
  };
  field("Signature", 0, 2, "0x55 0x55", "signature");
  field("Length", 2, 1, `${frame[2]} = ${payload.length} payload + 2`, "length");
  field("Command", 3, 1, `${commandHex(command)} · ${commandName(command)}`, "command");
  const n = payload[0];
  const rx = direction === "RX";
  if (command === protocol.COMMAND.GET_BATTERY_VOLTAGE && rx && payload.length === 2) {
    const mv = u16(payload, 0);
    field("Voltage", 4, 2, `${mv} mV · ${(mv / 1000).toFixed(3)} V`);
  } else if (command === protocol.COMMAND.GET_SERVO_POSITION && rx && n > 0 && payload.length === 1 + 3 * n) {
    field("Servo count", 4, 1, String(n));
    for (let i = 1; i < payload.length; i += 3) {
      field("Servo ID", 4 + i, 1, String(payload[i]));
      field(`Position · servo ${payload[i]}`, 5 + i, 2, String(u16(payload, i + 1)));
    }
  } else if (!rx && [protocol.COMMAND.GET_SERVO_POSITION, protocol.COMMAND.SERVO_OFF].includes(command)
      && n > 0 && payload.length === 1 + n) {
    field("Servo count", 4, 1, String(n));
    for (let i = 0; i < n; i++) field("Servo ID", 5 + i, 1, String(payload[1 + i]));
  } else if (!rx && command === protocol.COMMAND.SERVO_MOVE && n > 0 && payload.length === 3 + 3 * n) {
    field("Servo count", 4, 1, String(n));
    field("Duration", 5, 2, u16(payload, 1) + " ms");
    for (let i = 3; i < payload.length; i += 3) {
      field("Servo ID", 4 + i, 1, String(payload[i]));
      field(`Position · servo ${payload[i]}`, 5 + i, 2, String(u16(payload, i + 1)));
    }
  } else if (!rx && [protocol.COMMAND.ACTION_GROUP_RUN, protocol.COMMAND.ACTION_GROUP_SPEED].includes(command)
      && payload.length === 3) {
    field("Action group", 4, 1, String(payload[0]));
    field(command === protocol.COMMAND.ACTION_GROUP_RUN ? "Repetitions" : "Percent",
      5, 2, String(u16(payload, 1)));
  } else if (payload.length) {
    field("Payload", 4, payload.length, "Raw bytes (shape not interpreted)");
  }
  return { command, name: commandName(command), length: frame.length,
    payloadLength: payload.length, fields };
}

/** Keep only a bounded history of logical packets, never USB serial numbers or HID padding. */
export class PacketTrace {
  #entries = [];
  #sequence = 0;
  #limit;
  #onChange;
  constructor({ limit = 200, onChange = () => {} } = {}) {
    require(Number.isInteger(limit) && limit > 0, "invalid-limit");
    this.#limit = limit;
    this.#onChange = onChange;
  }

  add({ direction, packet = null, model, transport, message = "" }) {
    require(["TX", "RX", "PREVIEW", "ERROR", "INFO"].includes(direction), "invalid-direction");
    const bytes = packet === null ? null : Object.freeze(Array.from(protocol.asBytes(packet)));
    let command = null;
    if (bytes) {
      try { command = protocol.decodeFrame(bytes).command; } catch { /* retain malformed logical frames */ }
    }
    const entry = Object.freeze({
      sequence: ++this.#sequence, timestamp: new Date().toISOString(),
      direction, model, transport, command, bytes, message: String(message),
    });
    this.#entries.push(entry);
    if (this.#entries.length > this.#limit) this.#entries.shift();
    // Diagnostics must not interfere with sending or receiving packets.
    try { this.#onChange(entry); } catch (error) { console.error("Trace view failed", error); }
    return entry;
  }

  get entries() { return [...this.#entries]; }
  get size() { return this.#entries.length; }
  clear() {
    this.#entries = [];
    try { this.#onChange(null); } catch (error) { console.error("Trace view failed", error); }
  }
  export() {
    return { format: "xarm-api-workbench-trace", version: VERSION,
      framing: "logical-controller-packets", entries: this.entries };
  }
}

/** Decorates the SDK's logical transport interface, not browser-specific HID APIs. */
export class TraceTransport {
  #transport;
  #record;
  constructor(transport, trace, model, kind) {
    this.#transport = transport;
    this.#record = entry => trace.add({ model, transport: kind, ...entry });
  }
  get model() { return this.#transport.model; }
  get motionMode() { return this.#transport.motionMode; }
  open() { return this.#transport.open(); }
  close() { return this.#transport.close(); }
  subscribe(listener) {
    return this.#transport.subscribe(event => {
      if (event.packet) this.#record({ direction: "RX", packet: event.packet });
      if (event.error) this.#record({ direction: "ERROR", message: event.error.message });
      listener(event);
    });
  }
  send(packet) {
    // TX means an attempt passed to the transport, not a device acknowledgement.
    this.#record({ direction: "TX", packet });
    return this.#transport.send(packet);
  }
}

/** Separate read-only dispatch and explicitly armed movement. */
export class WorkbenchSession {
  #controller;
  #model;
  #kind;
  constructor(trace = new PacketTrace()) { this.trace = trace; }
  get state() { return this.#controller?.state ?? "disconnected"; }
  get model() { return this.#model; }
  get kind() { return this.#kind; }
  get lastError() { return this.#controller?.lastError; }
  get motionMode() { return this.#controller?.motionMode ?? "unsupported"; }
  get motionArmed() { return this.#controller?.motionArmed ?? false; }
  get motionBaseline() { return this.#controller?.motionBaseline ?? null; }

  async armMotion(options = {}) {
    require(this.state === "connected", "not-connected", "Connect first.");
    const result = await this.#controller.armMotion(options);
    this.trace.add({ direction: "INFO", model: this.#model, transport: this.#kind,
      message: result.mode === "controlled" ? "Controlled physical movement armed; baseline captured" : "Virtual movement armed" });
    return result;
  }

  disarmMotion() {
    if (!this.motionArmed) return;
    this.#controller.disarmMotion();
    this.trace.add({ direction: "INFO", model: this.#model, transport: this.#kind,
      message: "Movement authorization revoked (not a stop command)" });
  }

  async move(parameters) {
    require(this.state === "connected", "not-connected", "Connect first.");
    return this.#controller.moveServos(parameters.positions, parameters.durationMs);
  }

  async connect({ model, transport, kind }) {
    require(this.state === "disconnected", "invalid-state", "Disconnect first.");
    const traced = new TraceTransport(transport, this.trace, model, kind);
    this.#controller = new Controller({ model, transport: traced });
    this.#model = model;
    this.#kind = kind;
    await this.#controller.connect();
    this.trace.add({ direction: "INFO", model, transport: kind, message: "Connected" });
  }

  async disconnect() {
    if (this.state === "disconnected") return;
    await this.#controller.disconnect();
    this.trace.add({ direction: "INFO", model: this.#model, transport: this.#kind, message: "Disconnected" });
  }

  async read(key, parameters = {}) {
    require(this.state === "connected", "not-connected", "Connect a robot before reading.");
    require(commandAvailability(key, this.#model).mode === "read",
      "unsupported-command", "This command cannot be transmitted by the workbench.");
    if (key === "battery") {
      const millivolts = await this.#controller.getBatteryMillivolts();
      return { type: "battery", millivolts, volts: millivolts / 1000 };
    }
    if (key === "positions") {
      return { type: "positions", positions: await this.#controller.getPositions(parameters.ids) };
    }
    throw new XArmError("unsupported-command", "Only read-only commands are available.");
  }

  preview(key, model, parameters = {}) {
    const packet = buildPacket(key, model, parameters);
    return this.trace.add({ direction: "PREVIEW", packet, model, transport: "offline",
      message: "Encoded only — not transmitted" });
  }
}
