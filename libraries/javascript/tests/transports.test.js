import test from "node:test";
import assert from "node:assert/strict";
import {
  Controller, WebHIDTransport, WebSerialTransport, SERIAL_SETTINGS, protocol as p,
} from "../src/index.js";

const response = [85, 85, 4, 15, 231, 29];
const request = [85, 85, 2, 15];
const rejects = code => error => error.code === code;
const withFields = (name, fields) => Object.assign(new Event(name), fields);

class FakeHID extends EventTarget {
  vendorId = 0x0483;
  productId = 0x5750;
  opened = false;
  sends = [];
  async open() { this.opened = true; }
  async close() { this.opened = false; }
  async sendReport(id, data) {
    this.sends.push({ id, data: [...data] });
    const raw = new Uint8Array(80).fill(0xcc);
    raw.set(response, 8);
    this.dispatchEvent(withFields("inputreport", {
      reportId: 0, data: new DataView(raw.buffer, 8, 64),
    }));
  }
}

test("WebHID chooser uses matching identifiers and no transmission on open", async () => {
  const hid = new EventTarget();
  const device = new FakeHID();
  hid.requestDevice = async options => {
    assert.deepEqual(options, { filters: [{ vendorId: 0x0483, productId: 0x5750 }] });
    return [device];
  };
  const t = await WebHIDTransport.request({ hid });
  const c = new Controller({ model: "xarm1s", transport: t });
  await c.connect();
  assert.deepEqual(device.sends, []);
  assert.equal(await c.getBatteryVoltage(), 7.655);
  assert.deepEqual(device.sends, [{ id: 0, data: [...request, ...Array(60).fill(0)] }]);
  await c.disconnect();
  assert.equal(device.opened, false);
});
test("WebHID cancellation and wrong device are rejected", async () => {
  await assert.rejects(WebHIDTransport.request({ hid: { requestDevice: async () => [] } }),
    rejects("device-not-selected"));
  assert.throws(() => new WebHIDTransport({ vendorId: 1, productId: 2 }), rejects("wrong-device"));
});
test("WebHID invalid report ID faults request", async () => {
  const hid = new EventTarget();
  const device = new FakeHID();
  device.sendReport = async () => device.dispatchEvent(withFields("inputreport", {
    reportId: 1, data: new DataView(p.encodeHidReport(response).buffer),
  }));
  const c = new Controller({ model: "xarm1s", transport: new WebHIDTransport(device, { hid }) });
  await c.connect();
  await assert.rejects(c.getBatteryVoltage(), rejects("unexpected-report-id"));
  assert.equal(c.state, "faulted");
  await c.disconnect();
});
test("WebHID unplug interrupts response wait", async () => {
  const hid = new EventTarget();
  const device = new FakeHID();
  device.sendReport = async () => {};
  const c = new Controller({ model: "xarm1s", transport: new WebHIDTransport(device, { hid }) });
  await c.connect();
  const pending = c.getBatteryVoltage();
  await Promise.resolve();
  device.opened = false;
  hid.dispatchEvent(withFields("disconnect", { device }));
  await assert.rejects(pending, rejects("device-disconnected"));
  await c.disconnect();
});
test("WebHID never closes an already-open unowned device", async () => {
  const device = new FakeHID();
  device.opened = true;
  const c = new Controller({ model: "xarm1s", transport: new WebHIDTransport(device) });
  await assert.rejects(c.connect(), rejects("device-in-use"));
  await c.disconnect();
  assert.equal(device.opened, true);
});

class FakeSerial {
  writes = [];
  settings;
  input;
  closed = false;
  async open(settings) {
    this.settings = settings;
    this.readable = new ReadableStream({ start: c => { this.input = c; } });
    this.writable = new WritableStream({ write: packet => {
      this.writes.push([...packet]);
      this.input.enqueue(Uint8Array.from(response.slice(0, 2)));
      this.input.enqueue(Uint8Array.from(response.slice(2, 5)));
      this.input.enqueue(Uint8Array.from(response.slice(5)));
    } });
  }
  async close() {
    assert.equal(this.readable.locked, false);
    assert.equal(this.writable.locked, false);
    this.closed = true;
  }
}
test("WebSerial uses explicit settings, raw logical frame, fragmented reply and releases locks", async () => {
  const port = new FakeSerial();
  const t = await WebSerialTransport.request({ serial: { requestPort: async () => port } });
  const c = new Controller({ model: "xarm1s", transport: t });
  await c.connect();
  assert.deepEqual(port.settings, SERIAL_SETTINGS);
  assert.deepEqual(port.writes, []);
  assert.equal(await c.getBatteryVoltage(), 7.655);
  assert.deepEqual(port.writes, [request]);
  await c.disconnect();
  assert.equal(port.closed, true);
});
test("WebSerial handles stream end and explicit cleanup", async () => {
  const port = new FakeSerial();
  const c = new Controller({ model: "xarm1s", transport: new WebSerialTransport(port) });
  await c.connect();
  port.input.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(c.state, "faulted");
  assert.equal(c.lastError.code, "device-disconnected");
  await c.disconnect();
  assert.equal(port.closed, true);
});
test("WebSerial open failure does not close a port it does not own", async () => {
  const port = { open: async () => { throw new Error("Port busy"); }, close: async () => assert.fail("unowned port closed") };
  const c = new Controller({ model: "xarm1s", transport: new WebSerialTransport(port) });
  await assert.rejects(c.connect(), /Port busy/);
  await c.disconnect();
});
