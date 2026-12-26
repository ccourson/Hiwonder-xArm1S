import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { protocol as p } from "../../../libraries/javascript/src/index.js";

// Test the application's actual event wiring with minimal DOM doubles.
// Layout, permissions, and browser/device behavior are manual tests.
class Element {
  constructor(tag = "div") {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.handlers = {};
    this.value = "";
    this.disabled = false;
    this.hidden = false;
    this.checked = false;
    this.text = "";
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.text = ""; this.children = children; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, listener) { this.handlers[name] = listener; }
  async click() { if (!this.disabled && !this.hidden) return this.handlers.click?.(); }
  async change() { return this.handlers.change?.(); }
  async input() { return this.handlers.input?.(); }
  reportValidity() { return true; }
}

test("workbench browser-script wiring: reads, virtual movement, physical confirmation, and trace clear", async () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  elements.model.value = "xarm1s";
  elements.transport.value = "virtual";
  const original = globalThis.document;
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const secureDescriptor = Object.getOwnPropertyDescriptor(globalThis, "isSecureContext");
  const device = new class extends EventTarget {
    vendorId = 0x0483; productId = 0x5750; opened = false;
    writes = []; positions = { 1: 538, 2: 509, 3: 522, 4: 502, 5: 486, 6: 496 };
    async open() { this.opened = true; }
    async close() { this.opened = false; }
    async sendReport(id, data) {
      const { command, payload, packet } = p.decodeHidReport(data, id);
      this.writes.push([...packet]);
      if (command === 0x15) {
        const reply = [payload[0]];
        for (const sid of payload.slice(1)) {
          const pos = this.positions[sid];
          reply.push(sid, pos & 255, pos >>> 8);
        }
        const report = p.encodeHidReport(p.encodeFrame(command, reply));
        this.dispatchEvent(Object.assign(new Event("inputreport"), {
          reportId: 0, data: new DataView(report.buffer),
        }));
      } else if (command === 3) {
        this.positions[payload[3]] = payload[4] | (payload[5] << 8);
      }
    }
  };
  const hid = new EventTarget();
  hid.requestDevice = async () => [device];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hid } });
  Object.defineProperty(globalThis, "isSecureContext", { configurable: true, value: true });
  globalThis.document = { getElementById: id => elements[id], createElement: tag => new Element(tag), body: new Element("body") };
  const findCommand = label => elements["command-list"].children.find(item =>
    item.tagName === "button" && item.textContent.includes(label));
  function findInput(node, name) {
    if (node.name === name) return node;
    for (const child of node.children) {
      const found = findInput(child, name);
      if (found) return found;
    }
  }
  try {
    await import("../src/app.js");
    assert.equal(elements["state-text"].textContent, "Disconnected");
    assert.equal(elements.run.disabled, true);
    await elements.preview.click();
    assert.match(elements.result.textContent, /55 55 02 0F/);
    assert.match(elements.result.textContent, /not transmitted/);
    assert.match(elements["trace-list"].textContent, /PREVIEW/);

    await elements.connect.click();
    assert.equal(elements["state-text"].textContent, "Connected");
    assert.equal(elements.model.disabled, true);
    await elements.run.click();
    assert.match(elements.result.textContent, /7.655/);
    assert.match(elements["result-source"].textContent, /Simulated/);
    assert.match(elements["trace-list"].textContent, /TX55 55 02 0F/);
    assert.match(elements["trace-list"].textContent, /RX55 55 04 0F E7 1D/);
    assert.match(elements["packet-fields"].textContent, /7655 mV/);

    await findCommand("Servo positions").click();
    await elements.run.click();
    assert.match(elements.result.textContent, /Raw position/);
    assert.match(elements.result.textContent, /500/);

    await findCommand("Move servos").click();
    assert.equal(elements.run.hidden, true);
    const before = elements["trace-list"].children.length;
    await elements.preview.click();
    assert.match(elements.result.textContent, /55 55 08 03 01 E8 03 01 F4 01/);
    assert.equal(elements["trace-list"].children.length, before + 1);
    assert.match(elements["trace-list"].children.at(-1).textContent, /PREVIEW/);
    assert.equal(elements["send-move"].disabled, true);
    await elements["arm-motion"].click();
    assert.equal(elements["arm-state"].textContent, "Armed");
    findInput(elements["parameter-fields"], "servo-1").value = "520";
    findInput(elements["parameter-fields"], "duration").value = "10";
    await elements["send-move"].click();
    assert.match(elements.result.textContent, /Virtual packet accepted/);
    assert.match(elements["trace-list"].textContent, /TX55 55 08 03/);
    await new Promise(resolve => setTimeout(resolve, 30));
    await findCommand("Servo positions").click();
    await elements.run.click();
    assert.match(elements.result.textContent, /520/);
    await elements.disconnect.click();
    assert.equal(elements["state-text"].textContent, "Disconnected");

    elements.model.value = "learm";
    await elements.model.change();
    await findCommand("Servo positions").click();
    assert.equal(elements.run.hidden, true);
    assert.equal(elements.preview.hidden, true);
    assert.match(elements["command-note"].textContent, /does not provide position feedback/);

    await findCommand("Battery voltage").click();
    await elements.connect.click();
    await elements.run.click();
    assert.match(elements.result.textContent, /7.457/);
    await elements.disconnect.click();

    elements.model.value = "xarm1s";
    await elements.model.change();
    elements.transport.value = "hid";
    await elements.transport.change();
    await elements.connect.click();
    await findCommand("Move servos").click();
    assert.equal(elements["arm-motion"].disabled, true);
    assert.equal(device.writes.length, 0);
    elements["arm-confirm"].checked = true;
    await elements["arm-confirm"].change();
    await elements["arm-motion"].click();
    const target = findInput(elements["parameter-fields"], "servo-1");
    assert.equal(target.value, "538");
    assert.equal(target.min, "518");
    assert.equal(target.max, "558");
    assert.equal(device.writes.length, 1); // only baseline read
    assert.equal(elements["send-move"].disabled, true);
    target.value = "548";
    await target.input();
    findInput(elements["parameter-fields"], "duration").value = "1000";
    elements["send-confirm"].checked = true;
    await elements["send-confirm"].change();
    assert.equal(elements["send-move"].disabled, false);
    await target.input(); // changes revoke per-move confirmation
    assert.equal(elements["send-move"].disabled, true);
    elements["send-confirm"].checked = true;
    await elements["send-confirm"].change();
    await elements["send-move"].click();
    assert.match(elements.result.textContent, /readback within/);
    assert.deepEqual(device.writes.map(packet => packet[3]), [21, 21, 3, 21]);
    assert.equal(elements["send-confirm"].checked, false);
    await elements["disarm-motion"].click();
    assert.equal(elements["send-move"].disabled, true);
    await elements.disconnect.click();

    await elements.clear.click();
    assert.match(elements["trace-list"].textContent, /No packets yet/);
    assert.equal(elements.copy.disabled, true);
    assert.equal(elements.export.disabled, true);
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else delete globalThis.navigator;
    if (secureDescriptor) Object.defineProperty(globalThis, "isSecureContext", secureDescriptor);
    else delete globalThis.isSecureContext;
  }
});
