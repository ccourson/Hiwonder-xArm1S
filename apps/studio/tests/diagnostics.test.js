import test from "node:test";
import assert from "node:assert/strict";
import { WebHIDTransport, Controller, protocol as p } from "../../../libraries/javascript/src/index.js";
import { DiagnosticTrace, describePacket } from "../src/diagnostics.js";
import { StudioSession } from "../src/session.js";

class FakeHID extends EventTarget {
  vendorId = 0x0483; productId = 0x5750; opened = false;
  writes = []; moved = false; partial = false;
  async open() { this.opened = true; }
  async close() { this.opened = false; }
  receive(bytes, reportId = 0) {
    const body = Uint8Array.from(bytes);
    this.dispatchEvent(Object.assign(new Event("inputreport"), { reportId, data: new DataView(body.buffer) }));
  }
  async sendReport(id, data) {
    this.writes.push(Array.from(data));
    const { command, payload } = p.decodeHidReport(data, id);
    if (command === 3) {
      this.moved = true;
      // Arbitrary test packet, not a claim that firmware emits this event.
      this.receive(p.encodeHidReport(p.encodeFrame(0x99, [7])));
    } else if (command === 0x15) {
      const ids = Array.from(payload.slice(1)).filter(sid => !(this.partial && this.moved && sid === 1));
      const body = [ids.length, ...ids.flatMap(sid => [sid, 244, 1])];
      const report = p.encodeHidReport(p.encodeFrame(command, body));
      // Preserve nonzero padding when recording the unmodified raw report.
      report[63] = 0xA7;
      this.receive(report);
    }
  }
}
const makeTransport = device => new WebHIDTransport(device, { hid: new EventTarget() });

test("Studio records full HID reports, partial feedback, phase, no-ack traffic, and fault through reconnect", async () => {
  const device = new FakeHID(); device.partial = true;
  const session = new StudioSession();
  await session.connect({ model: "xarm1s", kind: "hid", transport: makeTransport(device) });
  // Idle unsolicited report.
  device.receive(p.encodeHidReport(p.encodeFrame(0x98, [])));
  await session.armMotion();
  await assert.rejects(session.move([{ id: 1, position: 779 }], 1), { code: "invalid-payload" });
  assert.equal(session.state, "faulted");
  assert.equal(session.motionArmed, false);
  assert.equal(device.writes.length, 4); // baseline, preflight, one move, post-move read
  const entries = session.trace.entries;
  assert.equal(entries.filter(e => e.layer === "hid-report" && e.direction === "TX").length, 4);
  const tx = entries.find(e => e.layer === "hid-report" && e.fields?.command === 3);
  assert.equal(tx.bytes.length, 64);
  assert.deepEqual(tx.fields.targets, [{ id: 1, position: 779 }]);
  assert.equal(tx.fields.durationMs, 1);
  const partial = entries.find(e => e.layer === "hid-report" && e.direction === "RX" && e.fields?.reportedCount === 5);
  assert.equal(partial.bytes[63], 0xA7);
  assert.equal(partial.reportId, 0);
  assert.equal(partial.fields.countMatchesPayload, true); // shape valid, requested six
  assert.deepEqual(partial.fields.positionRecords.map(p => p.id), [2, 3, 4, 5, 6]);
  const logical = entries.find(e => e.layer === "logical" && e.direction === "RX" && e.fields?.reportedCount === 5);
  assert.equal(logical.phase, "post-move-read");
  assert.equal(logical.expectedCommand, 0x15);
  assert.ok(entries.some(e => e.disposition === "unsolicited" && e.fields?.command === 0x98));
  assert.ok(entries.some(e => e.disposition === "no-ack-expected" && e.fields?.command === 0x99));
  const fault = entries.find(e => e.disposition === "connection-faulted");
  assert.equal(fault.phase, "post-move-read");
  assert.equal(fault.code, "invalid-payload");
  assert.equal(fault.exchange, logical.exchange);
  assert.equal(session.trace.lastFault.at(-1).sequence, fault.sequence);
  await assert.rejects(session.armMotion(), { code: "not-connected" });
  session.note("Two beeps (simulated test note)");
  await session.disconnect();
  await session.connect({ model: "xarm1s", kind: "hid", transport: makeTransport(device) });
  assert.equal(device.writes.length, 4); // reconnect does not send
  const exported = JSON.parse(JSON.stringify(session.trace.export()));
  assert.ok(exported.entries.some(e => e.connection === 2 && e.message === "Connected"));
  assert.ok(exported.entries.some(e => e.direction === "NOTE"));
  assert.ok(exported.lastFaultWindow.some(e => e.code === "invalid-payload"));
  await session.disconnect();
});

test("malformed raw HID bytes and wrong report ID survive validation failure", async () => {
  const device = new FakeHID(), session = new StudioSession();
  await session.connect({ model: "xarm1s", kind: "hid", transport: makeTransport(device) });
  device.receive([0, 1, 2], 9);
  assert.equal(session.state, "faulted");
  const malformed = session.trace.entries.find(e => e.layer === "hid-report");
  assert.deepEqual(malformed.bytes, [0, 1, 2]);
  assert.equal(malformed.reportId, 9);
  assert.equal(malformed.fields.framingError, "unexpected-report-id");
  assert.ok(session.trace.entries.some(e => e.code === "unexpected-report-id"));
  await session.disconnect();
});

test("trace is bounded, pins last fault evidence, isolates observers and exports snapshots", () => {
  const trace = new DiagnosticTrace({ limit: 3, onChange: () => { throw Error("UI unavailable"); } });
  const bytes = [85,85,2,15];
  trace.add({ direction: "TX", layer: "logical", bytes }); bytes[0] = 9;
  trace.add({ direction: "ERROR", code: "timeout", disposition: "connection-faulted" });
  for (let i=0;i<4;i++) trace.add({ direction: "INFO", message: String(i) });
  assert.equal(trace.size, 3); assert.equal(trace.dropped, 3);
  assert.equal(trace.lastFault[0].bytes[0], 85);
  const copy = trace.lastFault; copy[0].bytes[0] = 9;
  assert.equal(trace.lastFault[0].bytes[0], 85);
  assert.equal(trace.export().lastFaultWindow.length, 2);
  trace.clear(); assert.equal(trace.size, 0); assert.equal(trace.lastFault.length, 0);
});

test("packet inspector does not invent missing position records", () => {
  const f = describePacket(Array.from(p.encodeFrame(0x15,[6,2,0xF4,1])), "RX", "logical");
  assert.equal(f.reportedCount, 6); assert.equal(f.countMatchesPayload, false);
  assert.deepEqual(f.positionRecords, [{ id:2, position:500 }]);
});

test("diagnostic listeners cannot mutate sent bytes or break a normal transaction", async () => {
  const device = new FakeHID(), transport = makeTransport(device);
  const unsubscribe = transport.subscribeReports(event => { event.bytes.fill(0); throw Error("observer"); });
  const controller = new Controller({ model: "xarm1s", transport,
    onDiagnostic: event => { event.bytes?.fill(0); throw Error("observer"); } });
  await controller.connect();
  const result = await controller.getPositions();
  assert.equal(result.length, 6);
  assert.equal(device.writes[0][0], 0x55);
  unsubscribe(); await controller.disconnect();
});
