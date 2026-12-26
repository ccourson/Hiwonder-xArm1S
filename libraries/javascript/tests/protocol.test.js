import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PROFILES, getProfile, protocol as p } from "../src/index.js";

const fixtures = new URL("../../../protocol/fixtures/", import.meta.url);
const read = url => JSON.parse(readFileSync(url, "utf8"));
const arr = value => [...value];
const errorCode = code => error => error.code === code;
const positionMap = arr => Object.fromEntries(arr.map(({ id, position }) => [id, position]));

function requestFor(c) {
  const { command, payload } = p.decodeFrame(c.request.packet);
  switch (command) {
    case p.COMMAND.GET_BATTERY_VOLTAGE: return p.encodeBatteryRequest();
    case p.COMMAND.GET_SERVO_POSITION:
      return p.encodePositionRequest([...payload.slice(1)], c.model);
    case p.COMMAND.SERVO_MOVE:
      return p.encodeMoveRequest(Object.entries(c.expected.positions)
        .map(([id, position]) => ({ id: Number(id), position })), c.expected.durationMs, c.model);
    case p.COMMAND.SERVO_OFF: return p.encodeServoOffRequest(c.expected.ids, c.model);
    case p.COMMAND.ACTION_GROUP_RUN:
      return p.encodeActionRunRequest(c.expected.group, c.expected.repetitions);
    case p.COMMAND.ACTION_GROUP_STOP: return p.encodeActionStopRequest();
    case p.COMMAND.ACTION_GROUP_SPEED:
      return p.encodeActionSpeedRequest(c.expected.group, c.expected.percent);
    default: throw new Error("Missing fixture command");
  }
}

function responseFor(c, packet, options) {
  const { command } = p.decodeFrame(c.request.packet);
  if (command === p.COMMAND.GET_BATTERY_VOLTAGE) {
    assert.equal(p.decodeBatteryResponse(packet, options), c.response.millivolts);
  } else {
    const ids = c.request.packet.slice(5);
    const positions = p.decodePositionResponse(packet, ids, c.model, options);
    assert.deepEqual(positionMap(positions), c.response.positions);
    assert.deepEqual(positions.map(item => item.id), ids);
  }
}

const files = readdirSync(fixtures).filter(name => name.endsWith(".json")).sort();
assert.equal(files.length, 6);
for (const file of files) {
  for (const c of read(new URL(file, fixtures))) {
    test("shared fixture: " + c.name, () => {
      if (c.error) {
        let packet = c.packet;
        const hid = Object.hasOwn(c, "syntheticHidTail");
        if (hid) packet = [...packet, ...Array(64 - packet.length).fill(c.syntheticHidTail)];
        const options = { hid, reportId: c.reportId ?? 0 };
        assert.throws(() => {
          if (c.expectedCommand === p.COMMAND.GET_SERVO_POSITION) {
            p.decodePositionResponse(packet, c.requestedIds, c.model, options);
          } else {
            p.decodeBatteryResponse(packet, options);
          }
        }, errorCode(c.error));
      } else {
        assert.deepEqual(arr(requestFor(c)), c.request.packet);
        const report = p.encodeHidReport(c.request.packet);
        assert.equal(report.length, 64);
        assert.deepEqual(arr(report.slice(0, c.request.packet.length)), c.request.packet);
        assert.ok(report.slice(c.request.packet.length).every(val => val === 0));
        if (c.response) {
          responseFor(c, c.response.packet, {});
          if (Object.hasOwn(c.response, "syntheticHidTail")) {
            const report = new Uint8Array(64).fill(c.response.syntheticHidTail);
            report.set(c.response.packet);
            responseFor(c, report, { hid: true, reportId: 0 });
          }
        }
      }
    });
  }
}
test("canonical profiles are used directly and deeply immutable", () => {
  for (const name of ["xarm1s", "learm"]) {
    assert.deepEqual(getProfile(name), read(new URL("../../../protocol/profiles/" + name + ".json", import.meta.url)));
    assert.ok(Object.isFrozen(PROFILES[name].nominalRawPositionRanges["1"]));
  }
  assert.throws(() => getProfile("LOBOT"), errorCode("unknown-model"));
});
test("HID input respects DataView offset", () => {
  const full = new Uint8Array(80).fill(0x33);
  full.set([85, 85, 4, 15, 231, 29], 8);
  const view = new DataView(full.buffer, 8, 64);
  assert.equal(p.decodeBatteryResponse(view, { hid: true, reportId: 0 }), 7655);
});
test("HID overflow, short reports and invalid byte values are rejected", () => {
  assert.throws(() => p.encodeHidReport(p.encodeFrame(3, Array(61).fill(0))), errorCode("frame-too-large"));
  assert.throws(() => p.decodeHidReport([85, 85, 2, 15], 0), errorCode("invalid-report-size"));
  assert.throws(() => p.encodeFrame(3, [256]), errorCode("invalid-byte"));
  assert.throws(() => p.encodeFrame(3, [1.5]), errorCode("invalid-byte"));
  assert.throws(() => p.encodeFrame(3, Array(254).fill(0)), errorCode("frame-too-large"));
  assert.throws(() => p.decodeFrame([85, 85, 2, 15, 0]), errorCode("unexpected-trailing-data"));
});
test("model-dependent validation rejects invalid moves and position queries", () => {
  assert.throws(() => p.encodePositionRequest([1], "learm"), errorCode("unsupported-command"));
  assert.throws(() => p.encodePositionRequest(null, "xarm1s"), errorCode("invalid-payload"));
  assert.throws(() => p.encodePositionRequest([1, 1], "xarm1s"), errorCode("duplicate-id"));
  assert.throws(() => p.encodeServoOffRequest([7], "xarm1s"), errorCode("unexpected-id"));
  assert.throws(() => p.encodeMoveRequest([{ id: 1, position: 500 }], 1000, "learm"), errorCode("position-range"));
  assert.throws(() => p.encodeMoveRequest([{ id: 1, position: 500 }], 65536, "xarm1s"), errorCode("invalid-value"));
});
test("serial decoder handles arbitrary fragmentation and multiple frames", () => {
  const a = p.encodeFrame(15, [231, 29]);
  const b = p.encodeFrame(21, [1, 1, 244, 1]);
  const d = new p.SerialFrameDecoder();
  assert.deepEqual(d.push(a.slice(0, 1)), []);
  assert.deepEqual(d.push(a.slice(1, 4)), []);
  assert.deepEqual(d.push([...a.slice(4), ...b]), [a, b]);
});
test("serial decoder fails closed and clears malformed data", () => {
  const d = new p.SerialFrameDecoder();
  assert.throws(() => d.push([85, 85, 1, 15]), errorCode("invalid-length"));
  assert.throws(() => d.push([1]), errorCode("bad-signature"));
  assert.deepEqual(d.push([85, 85, 2, 15]), [Uint8Array.from([85, 85, 2, 15])]);
});
