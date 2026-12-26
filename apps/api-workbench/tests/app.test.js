import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
  reportValidity() { return true; }
}

test("workbench browser-script wiring: preview, connect, live read, model restriction and trace clear", async () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  elements.model.value = "xarm1s";
  elements.transport.value = "virtual";
  const original = globalThis.document;
  globalThis.document = { getElementById: id => elements[id], createElement: tag => new Element(tag), body: new Element("body") };
  const findCommand = label => elements["command-list"].children.find(item =>
    item.tagName === "button" && item.textContent.includes(label));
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

    await elements.clear.click();
    assert.match(elements["trace-list"].textContent, /No packets yet/);
    assert.equal(elements.copy.disabled, true);
    assert.equal(elements.export.disabled, true);
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
});
