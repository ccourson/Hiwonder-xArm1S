import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMANDS, commandAvailability, buildPacket, defaultParameters,
  hex, inspectPacket, PacketTrace, TraceTransport, WorkbenchSession,
} from "../src/workbench.js";
import { Transport, VirtualTransport, protocol } from "../../../libraries/javascript/src/index.js";

const code = expected => error => error.code === expected;

test("all seven commands produce established logical packet formats", () => {
  const examples = [
    ["battery", {}, "55 55 02 0F"],
    ["positions", { ids: [1, 2] }, "55 55 05 15 02 01 02"],
    ["move", { durationMs: 1000, positions: [{ id: 1, position: 500 }] }, "55 55 08 03 01 E8 03 01 F4 01"],
    ["off", { ids: [1, 2] }, "55 55 05 14 02 01 02"],
    ["run", { group: 2, repetitions: 3 }, "55 55 05 06 02 03 00"],
    ["stop", {}, "55 55 02 07"],
    ["speed", { group: 2, percent: 100 }, "55 55 05 0B 02 64 00"],
  ];
  assert.equal(COMMANDS.length, examples.length);
  for (const [key, params, expected] of examples) {
    assert.equal(hex(buildPacket(key, "xarm1s", params)), expected, key);
  }
});

test("LeArm feedback is unsupported and nominal raw movement ranges differ", () => {
  assert.equal(commandAvailability("positions", "learm").mode, "unsupported");
  assert.equal(commandAvailability("positions", "xarm1s").mode, "read");
  assert.match(commandAvailability("positions", "xarm1s").reason, /physical xArm1S via WebHID/);
  assert.throws(() => buildPacket("positions", "learm", { ids: [1] }), code("unsupported-command"));
  const params = defaultParameters("move", "learm");
  assert.deepEqual(params, { durationMs: 1000, positions: [{ id: 1, position: 2000 }] });
  assert.equal(hex(buildPacket("move", "learm", params)), "55 55 08 03 01 E8 03 01 D0 07");
  assert.throws(() => buildPacket("move", "learm", { durationMs: 1000, positions: [{ id: 1, position: 500 }] }), code("position-range"));
  assert.match(commandAvailability("off", "learm").reason, /unverified/);
});

test("invalid, duplicate and unsupported command inputs are rejected", () => {
  assert.throws(() => buildPacket("positions", "xarm1s", { ids: [] }), code("invalid-payload"));
  assert.throws(() => buildPacket("positions", "xarm1s", { ids: [1, 1] }), code("duplicate-id"));
  assert.throws(() => buildPacket("off", "xarm1s", { ids: [9] }), code("unexpected-id"));
  assert.throws(() => buildPacket("run", "xarm1s", { group: 256, repetitions: 1 }), code("invalid-value"));
  assert.throws(() => buildPacket("speed", "xarm1s", { group: 1, percent: -1 }), code("invalid-value"));
  assert.throws(() => buildPacket("raw", "xarm1s"), code("unknown-command"));
  assert.throws(() => buildPacket("battery", "other"), code("unknown-model"));
});

test("inspector explains header, little-endian voltage, offsets and field lengths", () => {
  const actual = [85, 85, 4, 15, 231, 29];
  const result = inspectPacket(actual, "RX");
  assert.equal(result.name, "Battery voltage");
  assert.equal(result.length, 6);
  assert.equal(result.payloadLength, 2);
  assert.deepEqual(result.fields.map(field => [field.offset, field.bytes.length]),
    [[0, 2], [2, 1], [3, 1], [4, 2]]);
  assert.equal(result.fields.at(-1).value, "7655 mV · 7.655 V");
  assert.deepEqual(result.fields.flatMap(field => field.bytes), actual);
});

test("inspector distinguishes positions request from out-of-order response", () => {
  const request = buildPacket("positions", "xarm1s", { ids: [1, 2] });
  assert.deepEqual(inspectPacket(request, "TX").fields.slice(3).map(field => field.value), ["2", "1", "2"]);
  const response = [85, 85, 9, 21, 2, 2, 188, 2, 1, 244, 1];
  const result = inspectPacket(response, "RX");
  assert.deepEqual(result.fields.slice(3).map(field => field.value), ["2", "2", "700", "1", "500"]);
  assert.deepEqual(result.fields.flatMap(field => field.bytes), response);
});

test("inspector decodes previewed movement fields and does not infer malformed payloads", () => {
  const move = buildPacket("move", "xarm1s", { durationMs: 2000, positions: [{ id: 1, position: 500 }, { id: 3, position: 700 }] });
  const result = inspectPacket(move);
  assert.deepEqual(result.fields.slice(3).map(field => field.value), ["2", "2000 ms", "1", "500", "3", "700"]);
  assert.deepEqual(result.fields.flatMap(field => field.bytes), [...move]);
  assert.match(inspectPacket([85, 85, 3, 15, 12], "RX").fields.at(-1).value, /not interpreted/);
  assert.throws(() => inspectPacket([85, 85, 4, 15, 12]), code("incomplete-frame"));
});

test("trace is bounded and export contains copies of immutable logical bytes", () => {
  const trace = new PacketTrace({ limit: 2 });
  const raw = protocol.encodeBatteryRequest();
  trace.add({ direction: "TX", packet: raw, model: "xarm1s", transport: "hid" });
  raw[0] = 1;
  assert.equal(trace.entries[0].bytes[0], 85);
  assert.ok(Object.isFrozen(trace.entries[0].bytes));
  trace.add({ direction: "INFO", message: "Connected" });
  trace.add({ direction: "ERROR", message: "Timeout" });
  const exported = trace.export();
  assert.equal(exported.framing, "logical-controller-packets");
  assert.deepEqual(exported.entries.map(entry => entry.sequence), [2, 3]);
  const clone = trace.entries;
  clone.pop();
  assert.equal(trace.size, 2);
  trace.clear();
  assert.equal(trace.size, 0);
});

test("xArm1S virtual session traces battery and position request/reply pairs", async () => {
  const wb = new WorkbenchSession();
  await wb.connect({ model: "xarm1s", transport: new VirtualTransport("xarm1s"), kind: "virtual" });
  assert.deepEqual(wb.trace.entries.map(entry => entry.direction), ["INFO"]);
  assert.deepEqual(await wb.read("battery"), { type: "battery", millivolts: 7655, volts: 7.655 });
  assert.deepEqual(await wb.read("positions", { ids: [2, 1] }),
    { type: "positions", positions: [{ id: 2, position: 500 }, { id: 1, position: 500 }] });
  const packets = wb.trace.entries.filter(entry => entry.bytes);
  assert.deepEqual(packets.map(entry => [entry.direction, hex(entry.bytes)]), [
    ["TX", "55 55 02 0F"], ["RX", "55 55 04 0F E7 1D"],
    ["TX", "55 55 05 15 02 02 01"], ["RX", "55 55 09 15 02 02 F4 01 01 F4 01"],
  ]);
  await wb.disconnect();
  assert.equal(wb.state, "disconnected");
});

test("LeArm virtual session can read battery and cannot transmit position query", async () => {
  const wb = new WorkbenchSession();
  await wb.connect({ model: "learm", transport: new VirtualTransport("learm"), kind: "virtual" });
  assert.equal((await wb.read("battery")).volts, 7.457);
  const count = wb.trace.size;
  await assert.rejects(wb.read("positions", { ids: [1] }), code("unsupported-command"));
  assert.equal(wb.trace.size, count);
  await wb.disconnect();
});

class SpyTransport extends Transport {
  sent = [];
  async open() { this.state = "open"; }
  async close() { this.state = "closed"; }
  async send(packet) { this.sent.push([...packet]); }
}

test("read dispatch rejects all non-read commands and previews never send", async () => {
  const robot = new SpyTransport();
  const wb = new WorkbenchSession();
  await wb.connect({ model: "xarm1s", transport: robot, kind: "hid" });
  for (const { key, mode } of COMMANDS) {
    if (mode !== "preview") continue;
    await assert.rejects(wb.read(key, defaultParameters(key, "xarm1s")), code("unsupported-command"));
    const entry = wb.preview(key, "xarm1s", defaultParameters(key, "xarm1s"));
    assert.equal(entry.direction, "PREVIEW");
    assert.equal(entry.transport, "offline");
  }
  assert.deepEqual(robot.sent, []);
  await wb.disconnect();
});

test("preview works offline and requires no transport", async () => {
  const wb = new WorkbenchSession();
  assert.equal(hex(wb.preview("battery", "xarm1s").bytes), "55 55 02 0F");
  assert.equal(wb.state, "disconnected");
  await assert.rejects(wb.read("battery"), code("not-connected"));
});

test("trace wrapper forwards packets, errors, and unsubscribe without exposing HID padding", async () => {
  const robot = new SpyTransport();
  const trace = new PacketTrace();
  const wrapped = new TraceTransport(robot, trace, "xarm1s", "hid");
  const events = [];
  const unsubscribe = wrapped.subscribe(event => events.push(event));
  await wrapped.open();
  await wrapped.send(protocol.encodeBatteryRequest());
  robot.emitPacket(protocol.encodeFrame(15, [231, 29]));
  robot.emitError(new Error("Device disconnected"));
  assert.deepEqual(trace.entries.map(entry => entry.direction), ["TX", "RX", "ERROR"]);
  assert.deepEqual(trace.entries[1].bytes, [85, 85, 4, 15, 231, 29]);
  assert.equal(events.length, 2);
  unsubscribe();
  robot.emitPacket(protocol.encodeFrame(15, [231, 29]));
  assert.equal(trace.size, 3);
  await wrapped.close();
});

test("transport disconnect faults the session; a new read cannot be transmitted", async () => {
  const robot = new SpyTransport();
  const wb = new WorkbenchSession();
  await wb.connect({ model: "xarm1s", transport: robot, kind: "hid" });
  const pending = wb.read("battery");
  await Promise.resolve();
  robot.emitError(new Error("Device removed"));
  await assert.rejects(pending, /Device removed/);
  assert.equal(wb.state, "faulted");
  await assert.rejects(wb.read("battery"), code("not-connected"));
  assert.equal(robot.sent.length, 1);
  await wb.disconnect();
});

test("virtual Workbench arm, move, trace and position read use the SDK", async () => {
  let clock = 0;
  const wb = new WorkbenchSession();
  await wb.connect({ model: "xarm1s", transport: new VirtualTransport("xarm1s", { clock: () => clock }), kind: "virtual" });
  await assert.rejects(wb.move({ positions: [{ id: 1, position: 550 }], durationMs: 1000 }), code("motion-disarmed"));
  const armed = await wb.armMotion();
  assert.equal(armed.mode, "virtual");
  assert.equal(wb.motionArmed, true);
  const params = { positions: [{ id: 1, position: 550 }], durationMs: 1000 };
  wb.preview("move", "xarm1s", params);
  const result = await wb.move(params);
  assert.equal(result.delivery, "sent");
  clock = 1000;
  assert.deepEqual(await wb.read("positions", { ids: [1] }),
    { type: "positions", positions: [{ id: 1, position: 550 }] });
  const packets = wb.trace.entries.filter(entry => entry.bytes);
  assert.deepEqual(packets.map(entry => [entry.direction, entry.command]), [
    ["PREVIEW", 3], ["TX", 3], ["TX", 21], ["RX", 21],
  ]);
  wb.disarmMotion();
  assert.equal(wb.motionArmed, false);
  await assert.rejects(wb.move(params), code("motion-disarmed"));
  await wb.disconnect();
});
