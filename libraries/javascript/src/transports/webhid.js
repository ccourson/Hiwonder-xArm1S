import { Transport } from "./base.js";
import { HID, asBytes, decodeHidReport, encodeHidReport } from "../protocol.js";
import { XArmError, require } from "../errors.js";

export class WebHIDTransport extends Transport {
  #device;
  #hid;
  #owned = false;
  #reportListeners = new Set();

  constructor(device, { hid = globalThis.navigator?.hid } = {}) {
    super();
    require(device?.vendorId === HID.vendorId && device?.productId === HID.productId,
      "wrong-device", "Select a compatible LOBOT USB HID interface.");
    this.#device = device;
    this.#hid = hid;
  }

  get motionMode() { return "webhid"; }

  static get available() { return Boolean(globalThis.navigator?.hid); }

  // Call directly from a user gesture (e.g. the Connect button).
  static async request({ hid = globalThis.navigator?.hid } = {}) {
    require(hid?.requestDevice, "webhid-unavailable", "WebHID is not available in this browser context.");
    const devices = await hid.requestDevice({
      filters: [{ vendorId: HID.vendorId, productId: HID.productId }],
    });
    require(devices.length === 1, "device-not-selected", "Select exactly one compatible USB device.");
    return new WebHIDTransport(devices[0], { hid });
  }

  /** Observe copies of complete HID report bodies, before RX validation.
   * TX denotes an attempted report write, not acknowledgement.
   * Diagnostics never participate in protocol decoding or motion authorization.
   */
  subscribeReports(listener) {
    require(typeof listener === "function", "invalid-listener");
    this.#reportListeners.add(listener);
    return () => this.#reportListeners.delete(listener);
  }

  #recordReport(direction, reportId, data) {
    for (const listener of this.#reportListeners) {
      try { listener({ direction, reportId, bytes: Array.from(asBytes(data)) }); }
      catch { /* Observers cannot interrupt communication. */ }
    }
  }

  #onReport = event => {
    if (this.state !== "open") return;
    this.#recordReport("RX", event.reportId, event.data);
    try {
      this.emitPacket(decodeHidReport(event.data, event.reportId).packet);
    } catch (error) {
      this.emitError(error);
    }
  };

  #onDisconnect = event => {
    if (event.device === this.#device && this.state !== "closed") {
      this.emitError(new XArmError("device-disconnected", "The HID device was disconnected."));
    }
  };

  async open() {
    this.assertClosed();
    require(!this.#device.opened, "device-in-use", "The HIDDevice is already open.");
    this.state = "opening";
    this.#device.addEventListener("inputreport", this.#onReport);
    this.#hid?.addEventListener("disconnect", this.#onDisconnect);
    try {
      await this.#device.open();
      this.#owned = true;
      this.state = "open";
    } catch (error) {
      this.#detach();
      this.state = "closed";
      throw error;
    }
  }

  #detach() {
    this.#device.removeEventListener("inputreport", this.#onReport);
    this.#hid?.removeEventListener("disconnect", this.#onDisconnect);
  }

  async send(packet) {
    this.assertOpen();
    const report = encodeHidReport(packet);
    this.#recordReport("TX", HID.reportId, report);
    await this.#device.sendReport(HID.reportId, report);
  }

  async close() {
    if (this.state === "closed") return;
    require(this.state === "open", "transport-busy");
    this.state = "closing";
    this.#detach();
    try {
      if (this.#owned && this.#device.opened) await this.#device.close();
      this.#owned = false;
      this.state = "closed";
    } catch (error) {
      // Keep ownership so the caller can retry explicit cleanup.
      this.state = "open";
      throw error;
    }
  }
}
