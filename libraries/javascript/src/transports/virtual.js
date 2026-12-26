import { Transport } from "./base.js";
import { COMMAND, decodeFrame, encodeFrame, validateIds, validatePosition } from "../protocol.js";
import { getProfile } from "../profiles.js";
import { require } from "../errors.js";

/** Deterministic, in-memory, read-only virtual robot. No hardware calls. */
export class VirtualTransport extends Transport {
  #model;
  #voltage;
  #positions;

  constructor(model, { millivolts, positions = {} } = {}) {
    super();
    const profile = getProfile(model);
    const voltage = millivolts ?? (model === "xarm1s" ? 7655 : 7457);
    require(Number.isInteger(voltage) && voltage >= 0 && voltage <= 65535,
      "invalid-value");
    this.#model = model;
    this.#voltage = voltage;
    this.#positions = Object.fromEntries(profile.servoIds.map(id => {
      const [min, max] = profile.nominalRawPositionRanges[id];
      return [id, validatePosition(id, positions[id] ?? Math.round((min + max) / 2), model)];
    }));
  }

  get model() { return this.#model; }

  async open() { this.assertClosed(); this.state = "open"; }
  async close() { this.state = "closed"; }

  async send(packet) {
    this.assertOpen();
    const { command, payload } = decodeFrame(packet);
    if (command === COMMAND.GET_BATTERY_VOLTAGE) {
      require(payload.length === 0, "invalid-payload");
      this.emitPacket(encodeFrame(command, [this.#voltage & 255, this.#voltage >>> 8]));
      return;
    }
    if (command === COMMAND.GET_SERVO_POSITION) {
      require(getProfile(this.#model).capabilities.servoPositionFeedback !== "unsupported",
        "unsupported-command");
      require(payload.length > 0 && payload[0] === payload.length - 1, "invalid-payload");
      const ids = validateIds([...payload.slice(1)], this.#model);
      const data = [ids.length];
      for (const id of ids) {
        const p = this.#positions[id];
        data.push(id, p & 255, p >>> 8);
      }
      this.emitPacket(encodeFrame(command, data));
      return;
    }
    require(false, "unsupported-command", "This virtual transport currently supports read-only commands.");
  }
}
