import {
  Controller, XArmError, getProfile, motionAvailability, VirtualTransport,
} from "../../../libraries/javascript/src/index.js";
import { validateTargets, validateDuration } from "./project.js";
import { DiagnosticTrace } from "./diagnostics.js";

export const VERSION = "0.3.2";
export function studioMotionMode(model, kind) {
  return motionAvailability(model, kind === "hid" ? "webhid" : kind);
}
function require(condition, code, message) {
  if (!condition) throw new XArmError(code, message);
}
export function waitDuration(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    // A browser timer may fire slightly early; do not sample an unfinished move.
    const deadline = performance.now() + ms;
    const done = () => {
      const remaining = deadline - performance.now();
      if (remaining > 0) { timer = setTimeout(done, Math.ceil(remaining)); return; }
      signal.removeEventListener("abort", abort); resolve();
    };
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    let timer = setTimeout(done, ms);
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
  #unsubscribeReports;
  #connection = 0;

  constructor({ wait = waitDuration, trace = new DiagnosticTrace() } = {}) {
    this.#wait = wait; this.trace = trace;
  }
  #record(event) {
    try { this.trace.add({ connection: this.#connection, model: this.#model, transport: this.#kind, ...event }); }
    catch { /* Diagnostic failures cannot affect robot behavior. */ }
  }
  note(message) {
    this.#record({ direction: "NOTE", layer: "studio", message: String(message).slice(0, 300) });
  }


  get state() { return this.#controller?.state ?? "disconnected"; }
  get kind() { return this.#kind; }
  get model() { return this.#model; }
  get busy() { return this.#busy; }
  get playing() { return Boolean(this.#playAbort); }
  get motionMode() { return this.#controller?.motionMode ?? "unsupported"; }
  get motionArmed() { return this.#controller?.motionArmed ?? false; }
  get physicalMotionPolicy() { return this.#controller?.physicalMotionPolicy ?? null; }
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
      this.#controller = new Controller({ model, transport,
        onDiagnostic: event => this.#record({ layer: "logical", ...event }) });
      this.#transport = transport;
      this.#model = model;
      this.#kind = kind;
      this.#connection++;
      this.#record({ direction: "INFO", layer: "studio", message: "Connecting" });
      this.#unsubscribeReports = transport.subscribeReports?.(event => this.#record({ layer: "hid-report", ...event }));
      await this.#controller.connect();
      this.#record({ direction: "INFO", layer: "studio", message: "Connected" });
    });
  }
  async disconnect() {
    return this.#exclusive(async () => {
      await this.#controller?.disconnect();
      this.#unsubscribeReports?.();
      this.#unsubscribeReports = undefined;
      this.#record({ direction: "INFO", layer: "studio", message: "Disconnected; trace retained" });
    });
  }
  async readPositions() {
    this.#connected();
    return this.#exclusive(async () => this.#controller.getPositions());
  }
  async readBattery() {
    this.#connected();
    return this.#exclusive(async () => this.#controller.getBatteryVoltage());
  }
  async armMotion({ physicalPolicy = "full" } = {}) {
    this.#connected();
    return this.#exclusive(async () => {
      const result = await this.#controller.armMotion({ confirmPhysical: true, physicalPolicy });
      this.#record({ direction: "INFO", layer: "studio", message: "Movement armed", result });
      return result;
    });
  }
  disarmMotion() {
    if (this.playing) this.stopPlayback();
    this.#controller?.disarmMotion();
    this.#record({ direction: "INFO", layer: "studio", message: "Movement disarmed; torque unchanged" });
  }
  async move(positions, durationMs) {
    this.#connected();
    require(this.motionMode !== "unsupported", "unsupported-motion", "Live movement is not enabled here.");
    const targets = validateTargets(this.#model, positions, { all: false });
    validateDuration(durationMs);
    return this.#exclusive(async () => {
      this.#record({ direction: "INFO", layer: "studio", message: "Requested move", targets, durationMs });
      try {
        const result = await this.#controller.moveServos(targets, durationMs);
        this.#record({ direction: "INFO", layer: "studio", message: result.withinTolerance === false
          ? "Readback outside tolerance; disarmed" : "Movement operation returned", result });
        return result;
      } catch (error) {
        this.#record({ direction: "ERROR", layer: "studio", code: error.code ?? "error",
          message: "Movement failed: " + error.message, targets, durationMs });
        throw error;
      }
    });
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
