import test from "node:test";
import assert from "node:assert/strict";
import { VirtualTransport, Transport } from "../../../libraries/javascript/src/index.js";
import { StudioSession, studioMotionMode, waitDuration } from "../src/session.js";
import { defaultTargets } from "../src/project.js";

const frame = (model, delta, name = "Pose") => ({ id: name, name, positions: defaultTargets(model).map(p => ({ ...p, position: p.position + delta })), durationMs: 10 });
async function virtual(model = "xarm1s", options = {}) {
  let now = 0;
  const transport = new VirtualTransport(model, { clock: () => now });
  const session = new StudioSession({ wait: async ms => { now += ms; }, ...options });
  await session.connect({ model, kind: "virtual", transport });
  return { session, transport, advance: ms => { now += ms; } };
}
test("virtual connection reads and explicit manual moves", async () => {
  const { session, advance } = await virtual();
  assert.equal(await session.readBattery(), 7.655);
  assert.equal((await session.readPositions())[0].position, 500);
  await assert.rejects(session.move([{ id: 1, position: 510 }], 10), /arm/i);
  await session.armMotion();
  await session.move([{ id: 1, position: 510 }], 10); advance(10);
  assert.equal((await session.readPositions())[0].position, 510);
  session.disarmMotion(); assert.equal(session.motionArmed, false);
  await session.disconnect(); assert.equal(session.state, "disconnected");
});
test("virtual sequence plays in order and disarms", async () => {
  const { session } = await virtual();
  await session.armMotion();
  const events = [];
  const result = await session.playSequence([frame("xarm1s", 10, "A"), frame("xarm1s", -10, "B")], { onStep: e => events.push(e) });
  assert.deepEqual(result, { completed: 2, stopped: false });
  assert.deepEqual(events.map(e => e.frame.name + ":" + e.phase), ["A:start", "A:complete", "B:start", "B:complete"]);
  assert.equal(events.at(-1).observed[0].position, 490);
  assert.equal(session.motionArmed, false);
});
test("sequence rejects invalid later frame before sending earlier frame", async () => {
  const { session, advance } = await virtual();
  await session.armMotion();
  const invalid = frame("xarm1s", 10); invalid.durationMs = 0;
  await assert.rejects(session.playSequence([frame("xarm1s", 20), invalid]));
  advance(100); assert.equal((await session.readPositions())[0].position, 500);
});
test("stopping playback prevents the next send and disarms", async () => {
  let waiting;
  const started = new Promise(resolve => { waiting = resolve; });
  const { session, advance } = await virtual("xarm1s", { wait: (ms, signal) => { waiting(); return waitDuration(10000, signal); } });
  await session.armMotion();
  const task = session.playSequence([frame("xarm1s", 10), frame("xarm1s", 20)]);
  await started; assert.equal(session.playing, true);
  assert.equal(session.stopPlayback(), true);
  assert.deepEqual(await task, { completed: 0, stopped: true });
  assert.equal(session.motionArmed, false);
  advance(100); assert.equal((await session.readPositions())[0].position, 510);
});
test("LeArm virtual sequence has no fabricated feedback", async () => {
  const { session } = await virtual("learm");
  assert.equal(session.feedbackSupported, false);
  await assert.rejects(session.readPositions());
  await session.armMotion();
  let feedback;
  await session.playSequence([frame("learm", 10)], { onStep: e => { if (e.phase === "complete") feedback = e.observed; } });
  assert.equal(feedback, null);
});
test("physical sequence and unconfirmed movement cannot send packets", async () => {
  class Physical extends Transport {
    writes = 0;
    get motionMode() { return "webhid"; }
    async open() { this.state = "open"; }
    async close() { this.state = "closed"; }
    async send() { this.writes++; }
  }
  const transport = new Physical(), session = new StudioSession();
  await session.connect({ model: "xarm1s", kind: "hid", transport });
  assert.equal(session.motionMode, "controlled");
  await assert.rejects(session.playSequence([frame("xarm1s", 10)]), /virtual-only/);
  await assert.rejects(session.armMotion(), /confirm/i);
  await assert.rejects(session.move([{ id: 1, position: 510 }], 1000), /confirm/i);
  assert.equal(transport.writes, 0);
  assert.equal(studioMotionMode("learm", "hid"), "unsupported");
  assert.equal(studioMotionMode("xarm1s", "serial"), "unsupported");
});

test("Studio exposes read-only simulator snapshots for both profiles, never physical", async () => {
  for (const model of ["xarm1s", "learm"]) {
    const { session, advance } = await virtual(model);
    await session.armMotion();
    const initial = session.virtualSnapshot().positions[0].position;
    await session.move([{ id: 1, position: initial+100 }], 1000);
    advance(500);
    assert.equal(session.virtualSnapshot().positions[0].position, initial+50);
    assert.equal(session.virtualSnapshot().moving, true);
    advance(500);
    assert.equal(session.virtualSnapshot().positions[0].position, initial+100);
    assert.equal(session.virtualSnapshot().moving, false);
    await session.disconnect();
    assert.equal(session.virtualSnapshot(), null);
  }
  class Physical extends Transport {
    get motionMode() { return "webhid"; }
    async open(){ this.state="open"; }
    async close(){ this.state="closed"; }
    async send(){ throw new Error("Snapshot must never send"); }
  }
  const session=new StudioSession();
  await session.connect({model:"xarm1s",kind:"hid",transport:new Physical()});
  assert.equal(session.virtualSnapshot(), null);
  await session.disconnect();
});
