import {
  Controller, XArmError, getProfile, motionAvailability, VirtualTransport,
} from "../../../libraries/javascript/src/index.js";
import { validateTargets, validateDuration } from "./project.js";

export const VERSION = "0.2.0";
export function studioMotionMode(model, kind) {
  return motionAvailability(model, kind === "hid" ? "webhid" : kind);
}
function require(condition, code, message) {
  if (!condition) throw new XArmError(code, message);
}
export function waitDuration(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const done = () => { signal.removeEventListener("abort", abort); resolve(); };
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** App-level wrapper: explicit reads/moves, virtual-only sequence execution. */
export class StudioSession {
  #controller;
  #transport;
  #kind;
  #model;
  #busy = false;
  #playAbort;
  #wait;

  constructor({ wait = waitDuration } = {}) { this.#wait = wait; }
  get state() { return this.#controller?.state ?? "disconnected"; }
  get kind() { return this.#kind; }
  get model() { return this.#model; }
  get busy() { return this.#busy; }
  get playing() { return Boolean(this.#playAbort); }
  get motionMode() { return this.#controller?.motionMode ?? "unsupported"; }
  get motionArmed() { return this.#controller?.motionArmed ?? false; }
  get baseline() { return this.#controller?.motionBaseline ?? null; }
  get lastError() { return this.#controller?.lastError; }
  get feedbackSupported() {
    return this.#model ? getProfile(this.#model).capabilities.servoPositionFeedback !== "unsupported" : false;
  }
  async #exclusive(action) {
    require(!this.#busy, "busy", "Wait for the current operation.");
    this.#busy = true;
    try { return await action(); }
    finally { this.#busy = false; }
  }
  #connected() { require(this.state === "connected", "not-connected", "Connect a robot first."); }

  /** A simulator-only observation path. Never calls getPositions or sends a packet. */
  virtualSnapshot() {
    if (this.state !== "connected" || !(this.#transport instanceof VirtualTransport)) return null;
    return this.#transport.snapshot();
  }

  async connect({ model, kind, transport }) {
    require(this.state === "disconnected", "invalid-state", "Disconnect first.");
    return this.#exclusive(async () => {
      this.#controller = new Controller({ model, transport });
      this.#transport = transport;
      this.#model = model;
      this.#kind = kind;
      await this.#controller.connect();
    });
  }
  async disconnect() {
    return this.#exclusive(async () => { await this.#controller?.disconnect(); });
  }
  async readPositions() {
    this.#connected();
    return this.#exclusive(async () => this.#controller.getPositions());
  }
  async readBattery() {
    this.#connected();
    return this.#exclusive(async () => this.#controller.getBatteryVoltage());
  }
  async armMotion({ confirmPhysical = false } = {}) {
    this.#connected();
    return this.#exclusive(async () => this.#controller.armMotion({ confirmPhysical }));
  }
  disarmMotion() {
    if (this.playing) this.stopPlayback();
    this.#controller?.disarmMotion();
  }
  async move(positions, durationMs, { confirmPhysical = false } = {}) {
    this.#connected();
    require(this.motionMode !== "unsupported", "unsupported-motion", "Live movement is not enabled here.");
    if (this.motionMode === "controlled") {
      require(confirmPhysical === true, "physical-confirmation-required", "Confirm this individual physical move.");
    }
    const targets = validateTargets(this.#model, positions, { all: false });
    validateDuration(durationMs);
    return this.#exclusive(async () => this.#controller.moveServos(targets, durationMs));
  }
  async playSequence(steps, { onStep = () => {} } = {}) {
    this.#connected();
    require(this.motionMode === "virtual", "virtual-only", "Sequence playback is virtual-only.");
    require(this.motionArmed, "motion-disarmed", "Arm virtual movement before playback.");
    require(Array.isArray(steps) && steps.length > 0 && steps.length <= 500,
      "empty-sequence", "Add at least one valid sequence step.");
    // Validate and snapshot every frame before sending any command.
    const frames = steps.map(step => ({
      id: String(step.id), name: String(step.name),
      positions: validateTargets(this.#model, step.positions), durationMs: validateDuration(step.durationMs),
    }));
    return this.#exclusive(async () => {
      const controller = this.#controller;
      const abort = new AbortController();
      this.#playAbort = abort;
      let completed = 0;
      try {
        for (let index = 0; index < frames.length; index++) {
          if (abort.signal.aborted) break;
          const frame = frames[index];
          onStep({ index, total: frames.length, frame, phase: "start" });
          if (abort.signal.aborted) break;
          await controller.moveServos(frame.positions, frame.durationMs);
          await this.#wait(frame.durationMs, abort.signal);
          if (abort.signal.aborted) break;
          const observed = this.feedbackSupported ? await controller.getPositions() : null;
          completed++;
          onStep({ index, total: frames.length, frame, phase: "complete", observed });
        }
        return { completed, stopped: abort.signal.aborted };
      } catch (error) {
        if (abort.signal.aborted && error === abort.signal.reason) return { completed, stopped: true };
        throw error;
      } finally {
        this.#playAbort = undefined;
        controller.disarmMotion(); // end every sequence disarmed
      }
    });
  }
  stopPlayback() {
    if (!this.#playAbort) return false;
    this.#playAbort.abort(new XArmError("playback-stopped", "Sequence stopped."));
    this.#controller?.disarmMotion();
    return true;
  }
}
