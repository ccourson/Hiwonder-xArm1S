import test from "node:test";
import assert from "node:assert/strict";
import { Controller, Transport, VirtualTransport, WebHIDTransport, protocol as p } from "../src/index.js";

const code = expected => error => error.code === expected;
const baseline = { 1: 538, 2: 509, 3: 522, 4: 502, 5: 486, 6: 496 };
const requestCommand = packet => p.decodeFrame(packet).command;
const moves = packets => packets.filter(packet => requestCommand(packet) === p.COMMAND.SERVO_MOVE);
const newController = (transport, model = "xarm1s", options = {}) => new Controller({ model, transport, ...options });

test("virtual movement requires arming; interpolation and multiple IDs use the shared encoder", async () => {
  let now = 0;
  const t = new VirtualTransport("xarm1s", { clock: () => now });
  const c = newController(t);
  await c.connect();
  await assert.rejects(c.moveServo(1, 600, 1000), code("motion-disarmed"));
  assert.equal((await c.armMotion()).mode, "virtual");
  assert.equal(c.motionArmed, true);
  const result = await c.moveServos([{ id: 1, position: 600 }, { id: 2, position: 400 }], 1000);
  assert.equal(result.delivery, "sent");
  assert.equal(result.observedPositions, null);
  assert.equal(await c.getPosition(1), 500);
  now = 500;
  assert.deepEqual(await c.getPositions([1, 2]), [{ id: 1, position: 550 }, { id: 2, position: 450 }]);
  now = 1000;
  assert.deepEqual(await c.getPositions([1, 2]), [{ id: 1, position: 600 }, { id: 2, position: 400 }]);
  c.disarmMotion();
  await assert.rejects(c.moveServo(1, 500, 1000), code("motion-disarmed"));
  await c.disconnect();
  assert.equal(c.motionArmed, false);
});

test("virtual mid-motion retargeting interpolates from the current value", async () => {
  let now = 0;
  const c = newController(new VirtualTransport("xarm1s", { clock: () => now }));
  await c.connect();
  await c.armMotion();
  await c.moveServo(1, 600, 1000);
  now = 500;
  await c.moveServo(1, 450, 1000);
  now = 1000;
  assert.equal(await c.getPosition(1), 500);
  now = 1500;
  assert.equal(await c.getPosition(1), 450);
  await c.disconnect();
});

test("virtual LeArm can move in nominal model ranges but does not gain feedback", async () => {
  const c = newController(new VirtualTransport("learm"), "learm");
  await c.connect();
  await c.armMotion();
  await assert.rejects(c.moveServo(1, 500, 1000), code("position-range"));
  assert.equal((await c.moveServo(1, 2010, 1000)).delivery, "sent");
  await assert.rejects(c.getPosition(1), code("unsupported-command"));
  await c.disconnect();
});

class MockPhysical extends Transport {
  positions = { ...baseline };
  sent = [];
  holdRead = false;
  ignoredMotion = false;
  ignoredId = null;
  stallWrite = false;
  get motionMode() { return "webhid"; }
  async open() { this.state = "open"; }
  async close() { this.state = "closed"; }
  respondPositions(packet) {
    const { command, payload } = p.decodeFrame(packet);
    const ids = [...payload.slice(1)];
    const data = [ids.length];
    for (const id of ids) {
      const pos = this.positions[id];
      data.push(id, pos & 255, pos >>> 8);
    }
    this.emitPacket(p.encodeFrame(command, data));
  }
  async send(packet) {
    const bytes = [...packet];
    this.sent.push(bytes);
    const { command, payload } = p.decodeFrame(packet);
    if (command === p.COMMAND.GET_SERVO_POSITION) {
      if (!this.holdRead) this.respondPositions(packet);
    } else if (command === p.COMMAND.SERVO_MOVE) {
      if (this.stallWrite) await new Promise(() => {});
      if (!this.ignoredMotion) for (let i = 3; i < payload.length; i += 3) {
        if (payload[i] !== this.ignoredId) this.positions[payload[i]] = payload[i+1] | payload[i+2] << 8;
      }
    }
  }
}
const armed = async (t, options = {}) => {
  const c = newController(t, "xarm1s", options);
  await c.connect();
  await c.armMotion({ confirmPhysical: true });
  return c;
};

test("physical arming is explicit, performs only a six-servo read and snapshots baseline", async () => {
  const t = new MockPhysical();
  const c = newController(t);
  await c.connect();
  assert.equal(c.motionArmed, false);
  await assert.rejects(c.armMotion(), code("physical-confirmation-required"));
  await assert.rejects(c.moveServo(1, 548, 1000), code("motion-disarmed"));
  assert.deepEqual(t.sent, []);
  const a = await c.armMotion({ confirmPhysical: true });
  assert.equal(a.mode, "controlled");
  assert.deepEqual(t.sent, [[85, 85, 9, 21, 6, 1, 2, 3, 4, 5, 6]]);
  assert.equal(a.baseline[0].position, 538);
  a.baseline[0].position = 1;
  assert.equal(c.motionBaseline[0].position, 538);
  await assert.rejects(c.armMotion({ confirmPhysical: true }), code("already-armed"));
  await c.disconnect();
  assert.equal(c.motionArmed, false);
});

test("physical motion rejects out-of-envelope, multi-servo, and duration before any new transmission", async () => {
  const t = new MockPhysical();
  const c = await armed(t);
  await assert.rejects(c.moveServo(1, 559, 1000), code("motion-envelope"));
  await assert.rejects(c.moveServos([{ id: 1, position: 545 }, { id: 2, position: 515 }], 1000), code("single-servo-only"));
  await assert.rejects(c.moveServo(1, 545, 999), code("physical-duration"));
  await assert.rejects(c.moveServo(1, 545, 5001), code("physical-duration"));
  assert.equal(t.sent.length, 1);
  await c.disconnect();
});

test("physical move checks actual position and refuses no-op and over-step targets", async () => {
  const t = new MockPhysical();
  const c = await armed(t);
  await assert.rejects(c.moveServo(1, 538, 1000), code("no-movement"));
  t.positions[1] = 520;
  await assert.rejects(c.moveServo(1, 558, 1000), code("motion-step"));
  assert.equal(moves(t.sent).length, 0);
  await c.disconnect();
});

test("drift beyond baseline envelope disarms and prevents physical movement", async () => {
  const t = new MockPhysical();
  const c = await armed(t);
  t.positions[5] = 510; // another servo left its envelope
  await assert.rejects(c.moveServo(1, 548, 1000), code("motion-envelope"));
  assert.equal(c.motionArmed, false);
  assert.equal(moves(t.sent).length, 0);
  await c.disconnect();
});

test("physical movement is locked through preflight, write, wait and six-servo readback", async () => {
  const t = new MockPhysical();
  const c = await armed(t);
  const targets = [{ id: 1, position: 548 }];
  const pending = c.moveServos(targets, 1000);
  targets[0].position = 900; // caller mutation must not change the encoded/checked target
  await assert.rejects(c.getBatteryVoltage(), code("busy"));
  const result = await pending;
  assert.equal(result.delivery, "sent");
  assert.equal(result.observedPositions[0].position, 548);
  assert.equal(result.withinTolerance, true);
  assert.equal(result.motionArmed, true);
  assert.deepEqual(t.sent.map(requestCommand), [21, 21, 3, 21]);
  assert.equal([...moves(t.sent)[0]].map(n => n.toString(16).padStart(2,"0")).join(" "),
    "55 55 08 03 01 e8 03 01 24 02");
  await c.disconnect();
});

test("readback discrepancy revokes further movement authorization", async () => {
  const t = new MockPhysical();
  t.ignoredMotion = true;
  const c = await armed(t);
  const result = await c.moveServo(1, 548, 1000);
  assert.equal(result.withinTolerance, false);
  assert.equal(result.observedPositions[0].position, 538);
  assert.equal(c.motionArmed, false);
  await assert.rejects(c.moveServo(1, 545, 1000), code("motion-disarmed"));
  assert.equal(moves(t.sent).length, 1);
  await c.disconnect();
});

test("uncertain write timeout faults and disarms without retry", async () => {
  const t = new MockPhysical();
  t.stallWrite = true;
  const c = await armed(t, { timeoutMs: 25 });
  await assert.rejects(c.moveServo(1, 548, 1000), code("timeout"));
  assert.equal(c.state, "faulted");
  assert.equal(c.motionArmed, false);
  assert.equal(moves(t.sent).length, 1);
  await assert.rejects(c.moveServo(1, 548, 1000), code("not-connected"));
  await c.disconnect();
});

test("disarm during preflight prevents transmission", async () => {
  const t = new MockPhysical();
  const c = await armed(t);
  t.holdRead = true;
  const pending = c.moveServo(1, 548, 1000);
  await Promise.resolve();
  c.disarmMotion();
  t.respondPositions(t.sent.at(-1));
  await assert.rejects(pending, code("motion-disarmed"));
  assert.equal(moves(t.sent).length, 0);
  await c.disconnect();
});

test("physical LeArm and unverified transports cannot arm without a write", async () => {
  const t = new MockPhysical();
  const learm = newController(t, "learm");
  await learm.connect();
  await assert.rejects(learm.armMotion({ confirmPhysical: true }), code("unsupported-motion"));
  assert.deepEqual(t.sent, []);
  await learm.disconnect();
  class Serial extends MockPhysical { get motionMode() { return "serial"; } }
  const serial = new Serial();
  const c = newController(serial);
  await c.connect();
  await assert.rejects(c.armMotion({ confirmPhysical: true }), code("unsupported-motion"));
  assert.deepEqual(serial.sent, []);
  await c.disconnect();
});

test("mocked WebHID transport advertises controlled motion and sends padded report body", async () => {
  const device = new class extends EventTarget {
    vendorId = 0x0483;
    productId = 0x5750;
    opened = false;
    writes = [];
    positions = { ...baseline };
    async open() { this.opened = true; }
    async close() { this.opened = false; }
    async sendReport(id, data) {
      assert.equal(id, 0);
      assert.equal(data.length, 64);
      const { command, packet, payload } = p.decodeHidReport(data, id);
      this.writes.push([...data]);
      assert.ok(data.slice(packet.length).every(byte => byte === 0));
      if (command === p.COMMAND.GET_SERVO_POSITION) {
        const response = [payload[0]];
        for (const sid of payload.slice(1)) {
          const pos = this.positions[sid];
          response.push(sid, pos & 255, pos >>> 8);
        }
        const report = p.encodeHidReport(p.encodeFrame(command, response));
        this.dispatchEvent(Object.assign(new Event("inputreport"),
          { reportId: 0, data: new DataView(report.buffer) }));
      } else if (command === p.COMMAND.SERVO_MOVE) {
        this.positions[payload[3]] = payload[4] | payload[5] << 8;
      }
    }
  };
  const c = newController(new WebHIDTransport(device, { hid: new EventTarget() }));
  await c.connect();
  await c.armMotion({ confirmPhysical: true });
  const result = await c.moveServo(1, 548, 1000);
  assert.equal(result.withinTolerance, true);
  assert.deepEqual(device.writes.map(report => report[3]), [21, 21, 3, 21]);
  assert.deepEqual(device.writes[2].slice(0, 10), [85, 85, 8, 3, 1, 232, 3, 1, 36, 2]);
  await c.disconnect();
});

test("disconnect after physical write interrupts settling and does not send readback or replay", async () => {
  const t = new MockPhysical();
  const c = await armed(t);
  const moving = c.moveServo(1, 548, 2000);
  const rejected = assert.rejects(moving, code("disconnected"));
  // Let the mock complete preflight and write; then disconnect during settle.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(moves(t.sent).length, 1);
  await c.disconnect();
  await rejected;
  assert.equal(c.motionArmed, false);
  assert.deepEqual(t.sent.map(requestCommand), [21, 21, 3]);
});

test("virtual malformed multi-servo packet cannot partially change positions", async () => {
  let now = 0;
  const t = new VirtualTransport("xarm1s", { clock: () => now });
  const c = newController(t);
  await c.connect();
  const malformed = p.encodeFrame(3, [2, 232, 3, 1, 88, 2, 9, 244, 1]);
  await assert.rejects(t.send(malformed), code("unexpected-id"));
  now = 1000;
  assert.equal(await c.getPosition(1), 500);
  await c.disconnect();
});

test("virtual snapshot samples shared interpolation without protocol traffic", async () => {
  let now = 0, emitted = 0;
  const t = new VirtualTransport("xarm1s", { clock: () => now });
  const c = newController(t);
  t.subscribe(() => emitted++);
  assert.throws(() => t.snapshot());
  await c.connect();
  await c.armMotion();
  await c.moveServos([{ id: 1, position: 600 }, { id: 6, position: 400 }], 1000);
  now = 250;
  const snapshot = t.snapshot();
  assert.equal(snapshot.moving, true);
  assert.equal(snapshot.positions[0].position, 525);
  assert.equal(snapshot.positions[5].position, 475);
  assert.equal(emitted, 0);
  snapshot.positions[0].position = 0;
  assert.equal(t.snapshot().positions[0].position, 525);
  assert.deepEqual(await c.getPositions(), t.snapshot().positions);
  assert.equal(emitted, 1);
  now = 1000;
  assert.equal(t.snapshot().moving, false);
  assert.equal(t.snapshot().positions[0].position, 600);
  await c.disconnect();
  assert.throws(() => t.snapshot());
});

test("virtual LeArm snapshot is simulator state, not a supported position read", async () => {
  let now = 0, emitted = 0;
  const t = new VirtualTransport("learm", { clock: () => now });
  const c = newController(t, "learm");
  t.subscribe(() => emitted++);
  await c.connect(); await c.armMotion();
  await c.moveServo(1, 2200, 1000);
  now = 500;
  assert.equal(t.snapshot().positions[0].position, 2100);
  assert.equal(t.snapshot().moving, true);
  await assert.rejects(c.getPosition(1), code("unsupported-command"));
  assert.equal(emitted, 0);
  now = 1000;
  assert.equal(t.snapshot().positions[0].position, 2200);
  assert.equal(t.snapshot().moving, false);
  await c.disconnect();
});

test("full nominal range is explicitly armed; all six targets are sent together", async () => {
  const t = new MockPhysical(), c = newController(t);
  await c.connect();
  await assert.rejects(c.armMotion({ physicalPolicy: "full" }), code("physical-confirmation-required"));
  await assert.rejects(c.armMotion({ confirmPhysical: true, physicalPolicy: "invalid" }), code("invalid-motion-policy"));
  const a = await c.armMotion({ confirmPhysical: true, physicalPolicy: "full" });
  assert.equal(a.physicalPolicy, "full");
  const targets = [0,1000,400,600,486,496].map((position,i)=>({id:i+1,position}));
  await assert.rejects(c.moveServo(1,1001,10), code("position-range"));
  await assert.rejects(c.moveServo(1,500,0), code("invalid-duration"));
  assert.equal(t.sent.length,1);
  const result = await c.moveServos(targets,10);
  assert.deepEqual(result.targets, targets);
  assert.deepEqual(result.observedPositions, targets);
  assert.equal(result.withinTolerance,true);
  assert.equal(result.motionArmed,true);
  assert.deepEqual(t.sent.map(requestCommand),[21,21,3,21]);
  assert.deepEqual(moves(t.sent)[0], [...p.encodeMoveRequest(targets,10,"xarm1s")]);
  await c.moveServo(1,700,10); // no baseline or per-step envelope
  c.disarmMotion();
  assert.equal(c.physicalMotionPolicy,null);
  await assert.rejects(c.moveServo(1,500,10),code("motion-disarmed"));
  await c.armMotion({confirmPhysical:true}); // safe default unchanged
  assert.equal(c.physicalMotionPolicy,"bench");
  await assert.rejects(c.moveServo(1,400,1000),code("motion-envelope"));
  await c.disconnect();
});

test("full range detects a mismatch on any selected servo and disarms", async () => {
  const t=new MockPhysical(),c=newController(t);
  t.ignoredId=2;
  await c.connect();
  await c.armMotion({confirmPhysical:true,physicalPolicy:"full"});
  const result=await c.moveServos([{id:1,position:700},{id:2,position:300}],10);
  assert.equal(result.withinTolerance,false);
  assert.equal(result.motionArmed,false);
  assert.equal(c.physicalMotionPolicy,null);
  assert.equal(moves(t.sent).length,1);
  await c.disconnect();
});

test("full range still prevents transmission when disarmed during preflight", async () => {
  const t=new MockPhysical(),c=newController(t);
  await c.connect();
  await c.armMotion({confirmPhysical:true,physicalPolicy:"full"});
  t.holdRead=true;
  const pending=c.moveServos([{id:1,position:700},{id:2,position:300}],10);
  await Promise.resolve();
  c.disarmMotion();
  t.respondPositions(t.sent.at(-1));
  await assert.rejects(pending,code("motion-disarmed"));
  assert.equal(moves(t.sent).length,0);
  await c.disconnect();
});
