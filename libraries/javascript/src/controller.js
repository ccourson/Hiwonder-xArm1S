import { XArmError, require } from "./errors.js";
import { getProfile } from "./profiles.js";
import {
  encodeBatteryRequest, decodeBatteryResponse, encodePositionRequest,
  decodePositionResponse, encodeMoveRequest, validateIds, asBytes,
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
  #physicalPolicy; // Selected only at an explicit arming operation.
  #armGeneration = 0;
  #onDiagnostic;
  #exchangeSequence = 0;

  constructor({ model, transport, timeoutMs = 1000, onDiagnostic } = {}) {
    this.#profile = getProfile(model);
    require(transport && ["open", "close", "send", "subscribe"].every(
      name => typeof transport[name] === "function"), "invalid-transport");
    require(transport.model === undefined || transport.model === model,
      "model-mismatch", "The selected model must match the virtual robot.");
    require(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647,
      "invalid-timeout");
    this.#transport = transport;
    this.#timeoutMs = timeoutMs;
    this.#onDiagnostic = typeof onDiagnostic === "function" ? onDiagnostic : null;
  }

  get state() { return this.#state; }
  get profile() { return this.#profile; }
  get lastError() { return this.#lastError; }
  get motionMode() { return motionAvailability(this.#profile.id, this.#transport.motionMode); }
  get motionArmed() { return this.#armed; }
  get physicalMotionPolicy() { return this.#physicalPolicy ?? null; }
  get motionBaseline() { return this.#baseline ? recordsFromMap(this.#baseline) : null; }

  disarmMotion() {
    // This revokes authorization. It does not stop a robot already moving.
    this.#armed = false;
    this.#baseline = undefined;
    this.#physicalPolicy = undefined;
    this.#armGeneration++;
  }

  #diagnostic(event) {
    if (!this.#onDiagnostic) return;
    try {
      const context = this.#pending ? {
        exchange: this.#pending.exchange, phase: this.#pending.phase,
        expectedCommand: this.#pending.expectsReply ? this.#pending.command : null,
      } : {};
      this.#onDiagnostic({ ...context, ...event, ...(event.bytes ? { bytes: Array.from(asBytes(event.bytes)) } : {}) });
    } catch { /* A diagnostic observer must never affect robot communication. */ }
  }

  #fault(error) {
    this.#diagnostic({ direction: "ERROR", code: error.code ?? "error",
      message: error.message ?? String(error), disposition: "connection-faulted" });
    this.disarmMotion();
    this.#lastError = error;
    this.#state = "faulted";
    this.#pending?.abort(error);
    this.#operation?.abort(error);
  }

  #onEvent = ({ packet, error }) => {
    if (packet && this.#onDiagnostic) {
      const disposition = this.#state !== "connected" ? "ignored-not-connected"
        : !this.#pending ? "unsolicited"
        : !this.#pending.expectsReply ? "no-ack-expected"
        : this.#pending.received ? "additional-response" : "response-candidate";
      this.#diagnostic({ direction: "RX", bytes: packet, disposition });
    }
    if (this.#state !== "connected" && this.#state !== "connecting") {
      if (error) this.#diagnostic({ direction: "ERROR", code: error.code ?? "error",
        message: error.message ?? String(error), disposition: "ignored-not-connected" });
      return;
    }
    if (error) {
      this.#fault(error);
    } else if (this.#state === "connected" && this.#pending) {
      this.#pending.received = true;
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

  async #exchange(packet, decode, operation, authorize = null, phase = "request") {
    this.#ready(operation);
    let receive, abort;
    const reply = decode ? new Promise(resolve => { receive = resolve; }) : Promise.resolve();
    const interrupted = new Promise((_, reject) => { abort = reject; });
    const pending = { receive: receive ?? (() => {}), abort, exchange: ++this.#exchangeSequence,
      command: packet[3], phase, expectsReply: Boolean(decode), received: false };
    this.#pending = pending;
    let transmissionAttempted = false;
    const timer = setTimeout(() => abort(new XArmError("timeout", "Controller request timed out.")),
      this.#timeoutMs);
    const write = Promise.resolve().then(() => {
      require(this.#state === "connected" && this.#pending === pending, "disconnected");
      if (authorize) authorize(); // check again immediately before sending
      transmissionAttempted = true;
      this.#diagnostic({ direction: "TX", bytes: packet, disposition: "attempt" });
      return this.#transport.send(packet);
    });

    try {
      const [, response] = await Promise.race([Promise.all([write, reply]), interrupted]);
      require(this.#state === "connected" && this.#pending === pending, "disconnected");
      const result = decode ? decode(response) : undefined;
      this.#diagnostic({ direction: "INFO", disposition: decode ? "response-validated" : "write-completed",
        message: decode ? "Response validated" : "Host write completed; no device acknowledgement assumed" });
      return result;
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

  async #readPositions(ids, operation, phase = "read-positions") {
    const requested = validateIds(ids, this.#profile.id);
    const packet = encodePositionRequest(requested, this.#profile.id);
    return this.#exchange(packet, response => decodePositionResponse(response, requested, this.#profile.id), operation, null, phase);
  }

  async getPositions(ids = this.#profile.servoIds) {
    return this.#readPositions(ids);
  }

  async getPosition(id) {
    const [result] = await this.getPositions([id]);
    return result.position;
  }

  async armMotion({ confirmPhysical = false, physicalPolicy = "bench" } = {}) {
    this.#ready();
    require(this.motionMode !== "unsupported", "unsupported-motion",
      "Physical movement testing is limited to xArm1S via WebHID.");
    require(["bench", "full"].includes(physicalPolicy), "invalid-motion-policy", "Choose bench or full motion policy.");
    if (this.motionMode === "controlled") {
      require(confirmPhysical === true, "physical-confirmation-required",
        "Confirm the physical robot is supported and the working volume is clear.");
    }
    require(!this.#armed, "already-armed", "Disarm before establishing a new baseline.");
    const generation = this.#armGeneration;
    return this.#exclusive(async operation => {
      const baseline = this.motionMode === "controlled"
        ? positionMap(await this.#readPositions(this.#profile.servoIds, operation, "arm-baseline")) : undefined;
      this.#ready(operation);
      require(this.#armGeneration === generation, "motion-disarmed", "Motion authorization was revoked.");
      this.#baseline = baseline;
      this.#physicalPolicy = baseline ? physicalPolicy : undefined;
      this.#armed = true;
      return { mode: this.motionMode, baseline: this.motionBaseline, physicalPolicy: this.physicalMotionPolicy };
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
    const bench = physical && this.#physicalPolicy === "bench";
    if (bench) {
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
        const current = positionMap(await this.#readPositions(this.#profile.servoIds, operation, "pre-move-read"));
        this.#assertArmed(generation);
        if (bench && !this.#withinEnvelope(current, baseline)) {
          this.disarmMotion();
          throw new XArmError("motion-envelope", "Current position left the armed envelope. Review and re-arm manually.");
        }
        const deltas = targets.map(({ id, position }) => Math.abs(position - current.get(id)));
        require(deltas.some(delta => delta > 0), "no-movement", "All targets equal the current positions; nothing was sent.");
        if (bench) require(deltas.every(delta => delta <= POLICY.maxStep), "motion-step",
          "Target differs by more than 20 raw units from current position.");
      }

      // No acknowledgement is assumed for command 0x03. Await host send
      // completion only, without replaying after an uncertain write.
      await this.#exchange(packet, null, operation, () => this.#assertArmed(generation), "move-write");
      const result = { targets, durationMs, delivery: "sent", mode: this.motionMode,
        observedPositions: null, withinTolerance: null, motionArmed: this.#armed };
      if (!physical) return result;

      // The duration plus a small settle interval is a host-side wait, NOT
      // a firmware completion event. Read feedback separately afterward.
      await delay(durationMs + POLICY.settleMs, operation.signal);
      const observed = await this.#readPositions(this.#profile.servoIds, operation, "post-move-read");
      const measured = positionMap(observed);
      const withinTolerance = targets.every(({ id, position }) => Math.abs(measured.get(id) - position) <= POLICY.readbackTolerance);
      if (!withinTolerance || (bench && !this.#withinEnvelope(measured, baseline))) this.disarmMotion();
      return { ...result, observedPositions: observed, withinTolerance, motionArmed: this.#armed };
    });
  }

  async moveServo(id, position, durationMs) {
    return this.moveServos([{ id, position }], durationMs);
  }
}
