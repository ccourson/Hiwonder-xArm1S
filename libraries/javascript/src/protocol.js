import { require } from "./errors.js";
import { getProfile } from "./profiles.js";

export const COMMAND = Object.freeze({
  SERVO_MOVE: 0x03,
  ACTION_GROUP_RUN: 0x06,
  ACTION_GROUP_STOP: 0x07,
  ACTION_GROUP_END: 0x08,
  ACTION_GROUP_SPEED: 0x0b,
  GET_BATTERY_VOLTAGE: 0x0f,
  SERVO_OFF: 0x14,
  GET_SERVO_POSITION: 0x15,
});

export const HID = Object.freeze({
  vendorId: 0x0483, productId: 0x5750, reportId: 0, reportBytes: 64,
});

export function asBytes(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    require(value instanceof Uint8Array || value instanceof DataView,
      "invalid-byte", "Expected an unsigned byte array or DataView.");
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  require(Array.isArray(value) && Array.from(value).every(
    b => Number.isInteger(b) && b >= 0 && b <= 255), "invalid-byte");
  return Uint8Array.from(value);
}

function unsigned(value, max, code = "invalid-value") {
  require(Number.isInteger(value) && value >= 0 && value <= max, code);
  return value;
}
function u16(value) {
  unsigned(value, 0xffff);
  return [value & 0xff, value >>> 8];
}
function readU16(data, index) {
  return data[index] | (data[index + 1] << 8);
}

export function encodeFrame(command, payload = []) {
  unsigned(command, 255, "invalid-command");
  const bytes = asBytes(payload);
  require(bytes.length <= 253, "frame-too-large");
  const result = new Uint8Array(bytes.length + 4);
  result.set([0x55, 0x55, bytes.length + 2, command]);
  result.set(bytes, 4);
  return result;
}

/** Parse one logical packet. Only HID reports may include trailing bytes. */
export function decodeFrame(value, { expectedCommand, hid = false, reportId = 0 } = {}) {
  const bytes = asBytes(value);
  if (hid) {
    require(reportId === HID.reportId, "unexpected-report-id");
    require(bytes.length === HID.reportBytes, "invalid-report-size");
  }
  require(bytes.length >= 4, "incomplete-header");
  require(bytes[0] === 0x55 && bytes[1] === 0x55, "bad-signature");
  require(bytes[2] >= 2, "invalid-length");
  const end = bytes[2] + 2;
  require(bytes.length >= end, "incomplete-frame");
  require(hid || bytes.length === end, "unexpected-trailing-data");
  const command = bytes[3];
  require(expectedCommand === undefined || command === expectedCommand,
    "unexpected-command");
  return { command, payload: bytes.slice(4, end), packet: bytes.slice(0, end) };
}

/** A WebHID report body contains no report-ID prefix. */
export function encodeHidReport(packet) {
  const frame = decodeFrame(packet).packet;
  require(frame.length <= HID.reportBytes, "frame-too-large");
  const report = new Uint8Array(HID.reportBytes);
  report.set(frame);
  return report;
}

export function decodeHidReport(data, reportId) {
  return decodeFrame(data, { hid: true, reportId });
}

/** Incremental serial framing, fail closed on malformed data. */
export class SerialFrameDecoder {
  #buffer = [];

  reset() { this.#buffer = []; }

  push(value) {
    const frames = [];
    try {
      for (const byte of asBytes(value)) {
        this.#buffer.push(byte);
        const n = this.#buffer.length;
        if (n <= 2) require(byte === 0x55, "bad-signature");
        if (n === 3) require(byte >= 2, "invalid-length");
        if (n >= 4 && n === this.#buffer[2] + 2) {
          frames.push(decodeFrame(this.#buffer).packet);
          this.reset();
        }
      }
    } catch (error) {
      this.reset();
      throw error;
    }
    return frames;
  }
}

export function validateIds(ids, model) {
  const profile = getProfile(model);
  require(Array.isArray(ids) && ids.length > 0, "invalid-payload");
  require(Array.from(ids).every(id => Number.isInteger(id) && profile.servoIds.includes(id)),
    "unexpected-id");
  require(new Set(ids).size === ids.length, "duplicate-id");
  return [...ids];
}

export function validatePosition(id, position, model) {
  const profile = getProfile(model);
  require(profile.servoIds.includes(id), "unexpected-id");
  const [min, max] = profile.nominalRawPositionRanges[id];
  require(Number.isInteger(position) && position >= min && position <= max,
    "position-range");
  return position;
}

export function encodeBatteryRequest() {
  return encodeFrame(COMMAND.GET_BATTERY_VOLTAGE);
}
export function decodeBatteryResponse(packet, options = {}) {
  const { payload } = decodeFrame(packet, { ...options, expectedCommand: COMMAND.GET_BATTERY_VOLTAGE });
  require(payload.length === 2, "invalid-payload");
  return readU16(payload, 0);
}

export function encodePositionRequest(ids, model) {
  const profile = getProfile(model);
  require(profile.capabilities.servoPositionFeedback !== "unsupported",
    "unsupported-command", "LeArm does not provide position feedback.");
  const validated = validateIds(ids, model);
  return encodeFrame(COMMAND.GET_SERVO_POSITION, [validated.length, ...validated]);
}
export function decodePositionResponse(packet, ids, model, options = {}) {
  const requested = validateIds(ids, model);
  require(getProfile(model).capabilities.servoPositionFeedback !== "unsupported",
    "unsupported-command");
  const { payload } = decodeFrame(packet, { ...options, expectedCommand: COMMAND.GET_SERVO_POSITION });
  require(payload.length >= 1 && payload[0] === requested.length &&
    payload.length === 1 + 3 * requested.length, "invalid-payload");
  const positions = {};
  for (let i = 1; i < payload.length; i += 3) {
    const id = payload[i];
    require(!Object.hasOwn(positions, id), "duplicate-id");
    require(requested.includes(id), "unexpected-id");
    positions[id] = validatePosition(id, readU16(payload, i + 1), model);
  }
  return requested.map(id => ({ id, position: positions[id] }));
}

// These pure encoders are exercised by conformance tests. The Controller
// exposes only explicitly armed movement; torque and action groups remain offline.
export function encodeMoveRequest(positions, durationMs, model) {
  require(Array.isArray(positions) && Array.from(positions).every(p => p && typeof p === "object"),
    "invalid-payload");
  const ids = validateIds(positions.map(p => p.id), model);
  const payload = [ids.length, ...u16(durationMs)];
  for (const { id, position } of positions) {
    payload.push(id, ...u16(validatePosition(id, position, model)));
  }
  return encodeFrame(COMMAND.SERVO_MOVE, payload);
}
export function encodeServoOffRequest(ids, model) {
  const validated = validateIds(ids, model);
  return encodeFrame(COMMAND.SERVO_OFF, [validated.length, ...validated]);
}
export function encodeActionRunRequest(group, repetitions) {
  return encodeFrame(COMMAND.ACTION_GROUP_RUN, [unsigned(group, 255), ...u16(repetitions)]);
}
export function encodeActionStopRequest() {
  return encodeFrame(COMMAND.ACTION_GROUP_STOP);
}
export function encodeActionSpeedRequest(group, percent) {
  return encodeFrame(COMMAND.ACTION_GROUP_SPEED, [unsigned(group, 255), ...u16(percent)]);
}
