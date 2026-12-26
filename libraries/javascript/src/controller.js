import { XArmError, require } from "./errors.js";
import { getProfile } from "./profiles.js";
import {
  encodeBatteryRequest, decodeBatteryResponse, encodePositionRequest,
  decodePositionResponse, encodeMoveRequest, validateIds,
} from "./protocol.js";
import { motionAvailability, PHYSICAL_MOTION_POLICY as POLICY } from "./motion.js";

const positionMap = records => new Map(records.map(({ id, position }) => [id, position]));
const recordsFromMap = positions => [...positions].map(([id, position]) => ({ id, position }));

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    const abort = () => { cleanup(); reject(signal.reason); };
    const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Asynchronous controller API; motion disabled unless explicitly armed. */
export class Controller {
  #transport;
  #profile;
  #timeoutMs;
  #state = "disconnected";
  #unsubscribe;
  #pending;
  #lastError;
  #operation;
  #armed = false;
  #baseline;
  #armGeneration = 0;

  constructor({ model, transport, timeoutMs = 1000 } = {}) {
    this.#profile = getProfile(model);
    require(transport && ["open", "close", "send", "subscribe"].every(
      name => typeof transport[name] === "function"), "invalid-transport");
    require(transport.model === undefined || transport.model === model,
      "model-mismatch", "The selected model must match the virtual robot.");
    require(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647,
      "invalid-timeout");
    this.#transport = transport;
    this.#timeoutMs = timeoutMs;
  }

  get state() { return this.#state; }
  get profile() { return this.#profile; }
  get lastError() { return this.#lastError; }
  get motionMode() { return motionAvailability(this.#profile.id, this.#transport.motionMode); }
  get motionArmed() { return this.#armed; }
  get motionBaseline() { return this.#baseline ? recordsFromMap(this.#baseline) : null; }

  disarmMotion() {
    // This revokes authorization. It does not stop a robot already moving.
    this.#armed = false;
    this.#baseline = undefined;
    this.#armGeneration++;
  }

  #fault(error) {
    this.disarmMotion();
    this.#lastError = error;
    this.#state = "faulted";
    this.#pending?.abort(error);
    this.#operation?.abort(error);
  }

  #onEvent = ({ packet, error }) => {
    if (this.#state !== "connected" && this.#state !== "connecting") return;
    if (error) {
      this.#fault(error);
    } else if (this.#state === "connected" && this.#pending) {
      this.#pending.receive(packet);
    }
    // No transaction ID; ignore unsolicited traffic while idle or sending
    // a command without an established acknowledgement.
  };

  async connect() {
    require(this.#state === "disconnected", "invalid-state",
      "Disconnect before opening another session.");
    this.disarmMotion();
    this.#state = "connecting";
    this.#lastError = undefined;
    try {
      this.#unsubscribe = this.#transport.subscribe(this.#onEvent);
      await this.#transport.open();
      if (this.#state === "faulted") throw this.#lastError;
      this.#state = "connected";
    } catch (error) {
      this.#fault(error);
      throw error;
    }
  }

  async disconnect() {
    if (this.#state === "disconnected") return;
    require(this.#state !== "connecting" && this.#state !== "disconnecting",
      "invalid-state", "Wait for the current connection operation.");
    this.disarmMotion();
    this.#state = "disconnecting";
    const error = new XArmError("disconnected", "Controller disconnected.");
    this.#pending?.abort(error);
    this.#operation?.abort(error);
    try {
      await this.#transport.close();
      this.#unsubscribe?.();
      this.#unsubscribe = undefined;
      this.#state = "disconnected";
    } catch (error) {
      this.#fault(error);
      throw error;
    }
  }

  #ready(operation) {
    require(this.#state === "connected", "not-connected",
      "Connect first; reconnect explicitly after an error.");
    require(!this.#operation || this.#operation === operation, "busy",
      "Wait for the outstanding motion operation.");
    require(!this.#pending, "busy", "Wait for the outstanding request.");
    if (operation) {
      require(this.#operation === operation && !operation.signal.aborted,
        "disconnected", "The motion operation was interrupted.");
    }
  }

  async #exclusive(action) {
    this.#ready();
    const operation = new AbortController();
    this.#operation = operation;
    try { return await action(operation); }
    finally { if (this.#operation === operation) this.#operation = undefined; }
  }

  async #exchange(packet, decode, operation, authorize = null) {
    this.#ready(operation);
    let receive, abort;
    const reply = decode ? new Promise(resolve => { receive = resolve; }) : Promise.resolve();
    const interrupted = new Promise((_, reject) => { abort = reject; });
    const pending = { receive: receive ?? (() => {}), abort };
    this.#pending = pending;
    let transmissionAttempted = false;
    const timer = setTimeout(() => abort(new XArmError("timeout", "Controller request timed out.")),
      this.#timeoutMs);
    const write = Promise.resolve().then(() => {
      require(this.#state === "connected" && this.#pending === pending, "disconnected");
      if (authorize) authorize(); // check again immediately before sending
      transmissionAttempted = true;
      return this.#transport.send(packet);
    });

    try {
      const [, response] = await Promise.race([Promise.all([write, reply]), interrupted]);
      require(this.#state === "connected" && this.#pending === pending, "disconnected");
      return decode ? decode(response) : undefined;
    } catch (error) {
      // A revoked authorization before writing is not an uncertain write.
      if (this.#state === "connected" && this.#pending === pending && transmissionAttempted) this.#fault(error);
      throw error;
    } finally {
      clearTimeout(timer);
      if (this.#pending === pending) this.#pending = undefined;
    }
  }

  async getBatteryMillivolts() {
    return this.#exchange(encodeBatteryRequest(), decodeBatteryResponse);
  }

  async getBatteryVoltage() {
    return (await this.getBatteryMillivolts()) / 1000;
  }

  async #readPositions(ids, operation) {
    const requested = validateIds(ids, this.#profile.id);
    const packet = encodePositionRequest(requested, this.#profile.id);
    return this.#exchange(packet, response => decodePositionResponse(response, requested, this.#profile.id), operation);
  }

  async getPositions(ids = this.#profile.servoIds) {
    return this.#readPositions(ids);
  }

  async getPosition(id) {
    const [result] = await this.getPositions([id]);
    return result.position;
  }

  async armMotion({ confirmPhysical = false } = {}) {
    this.#ready();
    require(this.motionMode !== "unsupported", "unsupported-motion",
      "Physical movement testing is limited to xArm1S via WebHID.");
    if (this.motionMode === "controlled") {
      require(confirmPhysical === true, "physical-confirmation-required",
        "Confirm the physical robot is supported and the working volume is clear.");
    }
    require(!this.#armed, "already-armed", "Disarm before establishing a new baseline.");
    const generation = this.#armGeneration;
    return this.#exclusive(async operation => {
      const baseline = this.motionMode === "controlled"
        ? positionMap(await this.#readPositions(this.#profile.servoIds, operation)) : undefined;
      this.#ready(operation);
      require(this.#armGeneration === generation, "motion-disarmed", "Motion authorization was revoked.");
      this.#baseline = baseline;
      this.#armed = true;
      return { mode: this.motionMode, baseline: this.motionBaseline };
    });
  }

  #assertArmed(generation) {
    require(this.#armed && this.#armGeneration === generation,
      "motion-disarmed", "Arm movement explicitly before sending.");
  }

  #withinEnvelope(positions, baseline) {
    return baseline && this.#profile.servoIds.every(id =>
      Math.abs(positions.get(id) - baseline.get(id)) <= POLICY.maxFromArmPosition);
  }

  async moveServos(positions, durationMs) {
    this.#ready();
    require(this.motionMode !== "unsupported", "unsupported-motion",
      "Physical movement testing is limited to xArm1S via WebHID.");
    const generation = this.#armGeneration;
    this.#assertArmed(generation);
    // Snapshot once so the policy and encoded packet use identical values,
    // even if the caller changes its input during asynchronous preflight.
    require(Array.isArray(positions) && Array.from(positions).every(target => target && typeof target === "object"),
      "invalid-payload");
    const targets = Array.from(positions, ({ id, position }) => ({ id, position }));
    const packet = encodeMoveRequest(targets, durationMs, this.#profile.id);
    require(durationMs > 0, "invalid-duration", "Movement duration must be positive.");
    const physical = this.motionMode === "controlled";
    const baseline = this.#baseline;
    if (physical) {
      require(targets.length === 1, "single-servo-only",
        "Initial physical tests permit exactly one servo per command.");
      require(durationMs >= POLICY.minDurationMs && durationMs <= POLICY.maxDurationMs,
        "physical-duration", "Physical tests require 1000–5000 ms duration.");
      const target = targets[0];
      require(Math.abs(target.position - baseline.get(target.id)) <= POLICY.maxFromArmPosition,
        "motion-envelope", "Target is outside the armed baseline ±20 raw units.");
    }

    return this.#exclusive(async operation => {
      if (physical) {
        const current = positionMap(await this.#readPositions(this.#profile.servoIds, operation));
        this.#assertArmed(generation);
        if (!this.#withinEnvelope(current, baseline)) {
          this.disarmMotion();
          throw new XArmError("motion-envelope", "Current position left the armed envelope. Review and re-arm manually.");
        }
        const { id, position } = targets[0];
        const delta = Math.abs(position - current.get(id));
        require(delta > 0, "no-movement", "Target equals the current position; nothing was sent.");
        require(delta <= POLICY.maxStep, "motion-step", "Target differs by more than 20 raw units from current position.");
      }

      // No acknowledgement is assumed for command 0x03. Await host send
      // completion only, without replaying after an uncertain write.
      await this.#exchange(packet, null, operation, () => this.#assertArmed(generation));
      const result = { targets, durationMs, delivery: "sent", mode: this.motionMode,
        observedPositions: null, withinTolerance: null, motionArmed: this.#armed };
      if (!physical) return result;

      // The duration plus a small settle interval is a host-side wait, NOT
      // a firmware completion event. Read feedback separately afterward.
      await delay(durationMs + POLICY.settleMs, operation.signal);
      const observed = await this.#readPositions(this.#profile.servoIds, operation);
      const measured = positionMap(observed);
      const target = targets[0];
      const withinTolerance = Math.abs(measured.get(target.id) - target.position) <= POLICY.readbackTolerance;
      if (!withinTolerance || !this.#withinEnvelope(measured, baseline)) this.disarmMotion();
      return { ...result, observedPositions: observed, withinTolerance, motionArmed: this.#armed };
    });
  }

  async moveServo(id, position, durationMs) {
    return this.moveServos([{ id, position }], durationMs);
  }
}
