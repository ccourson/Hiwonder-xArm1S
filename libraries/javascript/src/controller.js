import { XArmError, require } from "./errors.js";
import { getProfile } from "./profiles.js";
import {
  encodeBatteryRequest, decodeBatteryResponse,
  encodePositionRequest, decodePositionResponse, validateIds,
} from "./protocol.js";

/** Asynchronous, transport-independent, read-only controller API. */
export class Controller {
  #transport;
  #profile;
  #timeoutMs;
  #state = "disconnected";
  #unsubscribe;
  #pending;
  #lastError;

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

  #fault(error) {
    this.#lastError = error;
    this.#state = "faulted";
    this.#pending?.abort(error);
  }

  #onEvent = ({ packet, error }) => {
    if (this.#state !== "connected" && this.#state !== "connecting") return;
    if (error) {
      this.#fault(error);
    } else if (this.#state === "connected" && this.#pending) {
      this.#pending.receive(packet);
    }
    // The draft protocol has no correlation ID. Ignore unsolicited traffic
    // while idle; after any uncertain exchange require explicit disconnect.
  };

  async connect() {
    require(this.#state === "disconnected", "invalid-state",
      "Disconnect before opening another session.");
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
    this.#state = "disconnecting";
    this.#pending?.abort(new XArmError("disconnected", "Controller disconnected."));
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

  async #request(packet, decode) {
    require(this.#state === "connected", "not-connected",
      "Connect first; reconnect explicitly after an error.");
    require(!this.#pending, "busy", "Wait for the outstanding request.");

    let receive, abort;
    const reply = new Promise(resolve => { receive = resolve; });
    const interrupted = new Promise((_, reject) => { abort = reject; });
    const pending = { receive, abort };
    this.#pending = pending; // register before transmitting (a reply can be immediate)
    const timer = setTimeout(() => abort(new XArmError("timeout", "Controller request timed out.")),
      this.#timeoutMs);
    const write = Promise.resolve().then(() => {
      require(this.#state === "connected" && this.#pending === pending, "disconnected");
      return this.#transport.send(packet);
    });

    try {
      const [, response] = await Promise.race([Promise.all([write, reply]), interrupted]);
      require(this.#state === "connected", "disconnected");
      return decode(response);
    } catch (error) {
      if (this.#state === "connected") this.#fault(error);
      throw error;
    } finally {
      clearTimeout(timer);
      if (this.#pending === pending) this.#pending = undefined;
    }
  }

  async getBatteryMillivolts() {
    return this.#request(encodeBatteryRequest(), decodeBatteryResponse);
  }

  async getBatteryVoltage() {
    return (await this.getBatteryMillivolts()) / 1000;
  }

  async getPositions(ids = this.#profile.servoIds) {
    const requested = validateIds(ids, this.#profile.id);
    const packet = encodePositionRequest(requested, this.#profile.id);
    return this.#request(packet,
      response => decodePositionResponse(response, requested, this.#profile.id));
  }

  async getPosition(id) {
    const [result] = await this.getPositions([id]);
    return result.position;
  }
}
