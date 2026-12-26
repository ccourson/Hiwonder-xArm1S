import { Transport } from "./base.js";
import { SerialFrameDecoder, decodeFrame } from "../protocol.js";
import { XArmError, require } from "../errors.js";

export const SERIAL_SETTINGS = Object.freeze({
  baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none",
});

export class WebSerialTransport extends Transport {
  #port;
  #reader;
  #writer;
  #readTask;
  #owned = false;
  #decoder = new SerialFrameDecoder();

  constructor(port) {
    super();
    require(port?.open && port?.close, "invalid-port");
    this.#port = port;
  }

  static get available() { return Boolean(globalThis.navigator?.serial); }

  // The adapter may have a different USB VID/PID. Let the user select it.
  static async request({ serial = globalThis.navigator?.serial } = {}) {
    require(serial?.requestPort, "webserial-unavailable");
    return new WebSerialTransport(await serial.requestPort());
  }

  async open() {
    this.assertClosed();
    this.state = "opening";
    this.#decoder.reset();
    try {
      await this.#port.open({ ...SERIAL_SETTINGS });
      this.#owned = true;
      this.#reader = this.#port.readable.getReader();
      this.#writer = this.#port.writable.getWriter();
      this.state = "open";
      this.#readTask = this.#readLoop();
    } catch (error) {
      try {
        await this.#cleanup();
        this.state = "closed";
      } catch (cleanupError) {
        this.state = "open";
        throw new AggregateError([error, cleanupError], "Serial open and cleanup failed.");
      }
      throw error;
    }
  }

  async #readLoop() {
    try {
      while (this.state === "open") {
        const { value, done } = await this.#reader.read();
        if (this.state !== "open") break;
        if (done) throw new XArmError("device-disconnected", "The serial input stream ended.");
        for (const packet of this.#decoder.push(value)) this.emitPacket(packet);
      }
    } catch (error) {
      if (this.state === "open") this.emitError(error);
    }
  }

  async send(packet) {
    this.assertOpen();
    await this.#writer.write(decodeFrame(packet).packet);
  }

  async #cleanup() {
    // Cancel the pending read before releasing its lock and closing the port.
    if (this.#reader) {
      try { await this.#reader.cancel(); } catch { /* disconnected stream */ }
      await this.#readTask;
      this.#reader.releaseLock();
      this.#reader = undefined;
      this.#readTask = undefined;
    }
    if (this.#writer) {
      try { await this.#writer.abort(); } catch { /* disconnected stream */ }
      this.#writer.releaseLock();
      this.#writer = undefined;
    }
    if (this.#owned) {
      await this.#port.close();
      this.#owned = false;
    }
    this.#decoder.reset();
  }

  async close() {
    if (this.state === "closed") return;
    require(this.state === "open", "transport-busy");
    this.state = "closing";
    try {
      await this.#cleanup();
      this.state = "closed";
    } catch (error) {
      this.state = "open"; // cleanup may be retried explicitly
      throw error;
    }
  }
}
