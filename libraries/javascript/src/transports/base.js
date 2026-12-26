import { XArmError, require } from "../errors.js";

/**
 * Transport contract:
 * open(), close(), send(logicalPacket) return promises.
 * subscribe(fn) delivers { packet } or { error }; returns unsubscribe.
 * A transport instance is owned by one Controller while in use.
 */
export class Transport {
  #listeners = new Set();
  state = "closed";

  subscribe(listener) {
    require(typeof listener === "function", "invalid-listener");
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  emitPacket(packet) {
    for (const listener of this.#listeners) listener({ packet });
  }

  emitError(error) {
    const normalized = error instanceof Error ? error : new XArmError("transport-error", String(error));
    for (const listener of this.#listeners) listener({ error: normalized });
  }

  assertClosed() { require(this.state === "closed", "transport-busy"); }
  assertOpen() { require(this.state === "open", "transport-closed"); }
}
