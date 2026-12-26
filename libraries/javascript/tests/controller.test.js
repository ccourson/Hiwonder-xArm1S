import test from "node:test";
import assert from "node:assert/strict";
import { Controller, Transport, VirtualTransport, protocol as p } from "../src/index.js";

const rejects = code => error => error.code === code;

class ManualTransport extends Transport {
  sent = [];
  async open() { this.assertClosed(); this.state = "open"; }
  async close() { this.state = "closed"; }
  async send(packet) { this.assertOpen(); this.sent.push([...packet]); }
  reply(...bytes) { this.emitPacket(Uint8Array.from(bytes)); }
}
const controllerWith = (transport, options = {}) => new Controller({
  model: "xarm1s", transport, timeoutMs: 100, ...options,
});
const response = [85, 85, 4, 15, 231, 29];

test("xArm1S virtual voltage and position feedback", async () => {
  const c = controllerWith(new VirtualTransport("xarm1s", { positions: { 1: 300, 3: 700 } }));
  await c.connect();
  assert.equal(await c.getBatteryMillivolts(), 7655);
  assert.equal(await c.getBatteryVoltage(), 7.655);
  assert.equal(await c.getPosition(1), 300);
  assert.deepEqual(await c.getPositions([3, 1]), [{ id: 3, position: 700 }, { id: 1, position: 300 }]);
  assert.equal((await c.getPositions()).length, 6);
  await c.disconnect();
  assert.equal(c.state, "disconnected");
});
test("LeArm virtual voltage works; position feedback blocked with no fault", async () => {
  const c = controllerWith(new VirtualTransport("learm"), { model: "learm" });
  await c.connect();
  assert.equal(await c.getBatteryVoltage(), 7.457);
  await assert.rejects(c.getPositions([1]), rejects("unsupported-command"));
  assert.equal(c.state, "connected");
  await c.disconnect();
});
test("explicit model required and virtual model mismatch rejected", () => {
  assert.throws(() => new Controller({ transport: new VirtualTransport("xarm1s") }), rejects("unknown-model"));
  assert.throws(() => controllerWith(new VirtualTransport("learm")), rejects("model-mismatch"));
});
test("connect does not send any command; movement starts disarmed", async () => {
  const transport = new ManualTransport();
  const c = controllerWith(transport);
  await c.connect();
  assert.deepEqual(transport.sent, []);
  assert.equal(c.motionArmed, false);
  await assert.rejects(c.moveServo(1, 510, 1000), rejects("unsupported-motion"));
  assert.equal(c.servoOff, undefined);
  assert.equal(c.beep, undefined);
  await c.disconnect();
});
test("no command while disconnected", async () => {
  const transport = new ManualTransport();
  const c = controllerWith(transport);
  await assert.rejects(c.getBatteryVoltage(), rejects("not-connected"));
  assert.deepEqual(transport.sent, []);
});
test("invalid query does not send and concurrent requests are rejected", async () => {
  const transport = new ManualTransport();
  const c = controllerWith(transport);
  await c.connect();
  await assert.rejects(c.getPositions([7]), rejects("unexpected-id"));
  assert.deepEqual(transport.sent, []);
  const first = c.getBatteryVoltage();
  await assert.rejects(c.getBatteryVoltage(), rejects("busy"));
  assert.deepEqual(transport.sent, [[85, 85, 2, 15]]);
  transport.reply(...response);
  assert.equal(await first, 7.655);
  await c.disconnect();
});
test("timeout faults the session, blocks retry, and requires explicit reconnect", async () => {
  const transport = new ManualTransport();
  const c = controllerWith(transport, { timeoutMs: 15 });
  await c.connect();
  await assert.rejects(c.getBatteryVoltage(), rejects("timeout"));
  assert.equal(c.state, "faulted");
  transport.reply(...response); // stale response ignored
  await assert.rejects(c.getBatteryVoltage(), rejects("not-connected"));
  assert.equal(transport.sent.length, 1);
  await c.disconnect();
  await c.connect();
  const reply = c.getBatteryVoltage();
  await Promise.resolve();
  transport.reply(...response);
  assert.equal(await reply, 7.655);
  await c.disconnect();
});
test("deadline includes stalled write even if response has already arrived", async () => {
  class Stalled extends ManualTransport {
    async send(packet) {
      await super.send(packet);
      this.reply(...response);
      await new Promise(() => {});
    }
  }
  const c = controllerWith(new Stalled(), { timeoutMs: 15 });
  await c.connect();
  await assert.rejects(c.getBatteryVoltage(), rejects("timeout"));
  assert.equal(c.state, "faulted");
  await c.disconnect();
});
test("malformed reply faults session and never returns a reading", async () => {
  const transport = new ManualTransport();
  const c = controllerWith(transport);
  await c.connect();
  const reply = c.getBatteryVoltage();
  await Promise.resolve();
  transport.reply(85, 85, 3, 15, 9);
  await assert.rejects(reply, rejects("invalid-payload"));
  assert.equal(c.state, "faulted");
  await c.disconnect();
});
test("disconnect interrupts an outstanding request", async () => {
  const transport = new ManualTransport();
  const c = controllerWith(transport);
  await c.connect();
  const reply = c.getBatteryVoltage();
  const rejected = assert.rejects(reply, rejects("disconnected"));
  await c.disconnect();
  await rejected;
  assert.equal(c.state, "disconnected");
});
test("transport error faults an in-flight request and rejects subsequent calls", async () => {
  const transport = new ManualTransport();
  const c = controllerWith(transport);
  await c.connect();
  const reply = c.getBatteryVoltage();
  await Promise.resolve();
  transport.emitError(new Error("Adapter removed"));
  await assert.rejects(reply, /Adapter removed/);
  assert.equal(c.state, "faulted");
  await assert.rejects(c.getBatteryVoltage(), rejects("not-connected"));
  await c.disconnect();
});
test("write rejection faults the session even when no reply is received", async () => {
  class Failed extends ManualTransport {
    async send() { throw new Error("Write failed"); }
  }
  const c = controllerWith(new Failed());
  await c.connect();
  await assert.rejects(c.getBatteryVoltage(), /Write failed/);
  assert.equal(c.state, "faulted");
  await c.disconnect();
});
test("explicit disconnect cleans up after failed open", async () => {
  class Failed extends ManualTransport {
    async open() { this.state = "open"; throw new Error("Open failed"); }
  }
  const t = new Failed();
  const c = controllerWith(t);
  await assert.rejects(c.connect(), /Open failed/);
  assert.equal(c.state, "faulted");
  await c.disconnect();
  assert.equal(t.state, "closed");
  assert.equal(c.state, "disconnected");
});
test("virtual transport accepts movement but still rejects torque release", async () => {
  const transport = new VirtualTransport("xarm1s");
  await transport.open();
  await transport.send(p.encodeMoveRequest([{ id: 1, position: 500 }], 1000, "xarm1s"));
  await assert.rejects(transport.send(p.encodeServoOffRequest([1], "xarm1s")), rejects("unsupported-command"));
  await transport.close();
});
