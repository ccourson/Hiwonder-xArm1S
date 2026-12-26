import { Transport } from "./base.js";
import {
  COMMAND, decodeFrame, encodeFrame, validateIds, validatePosition,
} from "../protocol.js";
import { getProfile } from "../profiles.js";
import { require } from "../errors.js";

/** In-memory virtual robot with linear position interpolation; not physics. */
export class VirtualTransport extends Transport {
  #model;
  #voltage;
  #positions;
  #clock;
  #moves = new Map();

  constructor(model, { millivolts, positions = {}, clock = () => performance.now() } = {}) {
    super();
    const profile = getProfile(model);
    const voltage = millivolts ?? (model === "xarm1s" ? 7655 : 7457);
    require(Number.isInteger(voltage) && voltage >= 0 && voltage <= 65535,
      "invalid-value");
    require(typeof clock === "function", "invalid-clock");
    this.#model = model;
    this.#voltage = voltage;
    this.#clock = clock;
    this.#positions = Object.fromEntries(profile.servoIds.map(id => {
      const [min, max] = profile.nominalRawPositionRanges[id];
      return [id, validatePosition(id, positions[id] ?? Math.round((min + max) / 2), model)];
    }));
  }

  get model() { return this.#model; }
  get motionMode() { return "virtual"; }

  #sample(id, now) {
    const move = this.#moves.get(id);
    if (!move) return this.#positions[id];
    const progress = Math.max(0, Math.min(1, (now - move.started) / move.duration));
    const value = Math.round(move.from + (move.target - move.from) * progress);
    if (progress === 1) {
      this.#positions[id] = move.target;
      this.#moves.delete(id);
    }
    return value;
  }

  /** Internal simulated positions for visualization, not a protocol read.
   * Works for both virtual profiles, including LeArm (which has no feedback).
   * Returns copies sampled at one instant; never emits a packet.
   */
  snapshot() {
    this.assertOpen();
    const now = this.#clock();
    const positions = getProfile(this.#model).servoIds.map(id => ({ id, position: this.#sample(id, now) }));
    return { positions, moving: this.#moves.size > 0 };
  }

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
      const now = this.#clock();
      for (const id of ids) {
        const p = this.#sample(id, now);
        data.push(id, p & 255, p >>> 8);
      }
      this.emitPacket(encodeFrame(command, data));
      return;
    }
    if (command === COMMAND.SERVO_MOVE) {
      const count = payload[0];
      require(count > 0 && payload.length === 3 + count * 3, "invalid-payload");
      const duration = payload[1] | (payload[2] << 8);
      require(duration > 0, "invalid-value", "Virtual motion duration must be positive.");
      const targets = [];
      for (let i = 3; i < payload.length; i += 3) {
        const id = payload[i];
        const position = payload[i + 1] | (payload[i + 2] << 8);
        targets.push({ id, position: validatePosition(id, position, this.#model) });
      }
      validateIds(targets.map(target => target.id), this.#model);
      // Validate the entire packet before changing any virtual position.
      const now = this.#clock();
      for (const { id, position } of targets) {
        this.#moves.set(id, { from: this.#sample(id, now), target: position, started: now, duration });
      }
      return; // Motion write has no established acknowledgement.
    }
    require(false, "unsupported-command", "This virtual transport supports reads and servo movement.");
  }
}
