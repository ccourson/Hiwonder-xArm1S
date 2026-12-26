import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("battery example script: virtual readings, state and disconnect for both models", async () => {
  // Minimal DOM doubles exercise script wiring, not browser layout or permissions.
  const html = readFileSync(new URL("../examples/battery-voltage/index.html", import.meta.url), "utf8");
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, {
    textContent: "", value: "", disabled: false,
    handlers: {},
    addEventListener(name, callback) { this.handlers[name] = callback; },
    click() { return this.handlers.click?.(); },
  }]));
  elements.transport.value = "virtual";
  elements.model.value = "xarm1s";
  const originalDocument = globalThis.document;
  const originalInterval = globalThis.setInterval;
  globalThis.document = { getElementById: id => elements[id] };
  globalThis.setInterval = () => 0;
  try {
    await import("../examples/battery-voltage/app.js");
    assert.equal(elements.status.textContent, "Disconnected");
    assert.equal(elements.read.disabled, true);
    for (const [model, voltage] of [["xarm1s", "7.655"], ["learm", "7.457"]]) {
      elements.model.value = model;
      await elements.connect.click();
      assert.equal(elements.status.textContent, "Connected");
      assert.equal(elements.model.disabled, true);
      assert.equal(elements.voltage.textContent, "—");
      await elements.read.click();
      assert.equal(elements.voltage.textContent, voltage);
      assert.match(elements.details.textContent, /Simulated/);
      await elements.disconnect.click();
      assert.equal(elements.status.textContent, "Disconnected");
      assert.equal(elements.read.disabled, true);
      assert.equal(elements.voltage.textContent, "—");
    }
    await elements.clear.click();
    assert.equal(elements.log.textContent, "");
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    globalThis.setInterval = originalInterval;
  }
});
