import { Transport } from "./base.js";
import { HID, decodeHidReport, encodeHidReport } from "../protocol.js";
import { XArmError, require } from "../errors.js";

export class WebHIDTransport extends Transport {
  #device;
  #hid;
  #owned = false;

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

  #onReport = event => {
    if (this.state !== "open") return;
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
    await this.#device.sendReport(HID.reportId, encodeHidReport(packet));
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
