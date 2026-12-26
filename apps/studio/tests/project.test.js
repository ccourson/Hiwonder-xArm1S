import test from "node:test";
import assert from "node:assert/strict";
import { StudioProject, defaultTargets, validateTargets, validateDuration, loadProjects, saveProjects, STORAGE_KEY } from "../src/project.js";

const pose = (model = "xarm1s", delta = 0) => defaultTargets(model).map(p => ({ ...p, position: p.position + delta }));
test("model-specific midpoint defaults", () => {
  assert.deepEqual(pose().map(p => p.position), [500, 500, 500, 500, 500, 500]);
  assert.deepEqual(pose("learm").map(p => p.position), [2000, 1500, 1500, 1500, 1500, 1500]);
});
test("pose library copies records and validates names", () => {
  const p = new StudioProject("xarm1s"), targets = pose();
  const saved = p.addPose("  Home  ", targets);
  targets[0].position = 0; saved.positions[1].position = 0;
  assert.equal(p.getPose(saved.id).name, "Home");
  assert.deepEqual(p.getPose(saved.id).positions, pose());
  assert.throws(() => p.addPose("home", pose()), /already exists/);
  assert.throws(() => p.addPose(" ", pose()), /name/i);
});
test("rejects incomplete, duplicate, invalid and wrong model positions", () => {
  assert.throws(() => validateTargets("xarm1s", pose().slice(1)));
  assert.throws(() => validateTargets("xarm1s", [...pose().slice(1), pose()[1]]));
  assert.throws(() => validateTargets("xarm1s", [{ id: 7, position: 500 }], { all: false }));
  assert.throws(() => validateTargets("xarm1s", [{ id: 1, position: 1001 }], { all: false }));
  assert.throws(() => validateTargets("learm", pose()));
  assert.throws(() => validateTargets("xarm1s", [{ id: 1, position: 500.1 }], { all: false }));
  assert.deepEqual(validateTargets("xarm1s", pose().reverse()), pose());
});
test("durations require positive integer milliseconds", () => {
  for (const n of [0, 65536, 1.5, "100", NaN]) assert.throws(() => validateDuration(n));
  assert.equal(validateDuration(1), 1); assert.equal(validateDuration(65535), 65535);
});
test("sequence reorder, duration, rename and replacement", () => {
  const p = new StudioProject("xarm1s"), a = p.addPose("A", pose()), b = p.addPose("B", pose("xarm1s", 10));
  const first = p.addStep(a.id, 100), second = p.addStep(b.id, 250);
  p.moveStep(second.id, -1); p.setStepDuration(first.id, 750); p.renamePose(a.id, "Ready");
  p.replacePose(b.id, pose("xarm1s", 20));
  assert.deepEqual(p.playback().map(s => [s.name, s.durationMs, s.positions[0].position]), [["B", 250, 520], ["Ready", 750, 500]]);
  assert.throws(() => p.deletePose(a.id), /sequence/);
  p.deleteStep(first.id); p.deletePose(a.id); assert.equal(p.poses.length, 1);
});
test("round trip project JSON and new IDs after import", () => {
  const p = new StudioProject("learm"), a = p.addPose("A", pose("learm"));
  p.addStep(a.id, 100);
  const imported = StudioProject.import(JSON.parse(JSON.stringify(p.export())), "learm");
  assert.deepEqual(imported.export(), p.export());
  const b = imported.addPose("B", pose("learm", 10));
  assert.notEqual(b.id, a.id); imported.addStep(b.id, 100);
  assert.equal(new Set(imported.steps.map(s => s.id)).size, 2);
});
test("import refuses malformed projects, duplicate IDs and dangling references", () => {
  const p = new StudioProject("xarm1s"), a = p.addPose("A", pose()); p.addStep(a.id, 100);
  assert.throws(() => StudioProject.import(p.export(), "learm"), /model/i);
  assert.throws(() => StudioProject.import({ ...p.export(), version: 2 }));
  const bad = p.export(); bad.steps[0].poseId = "p999";
  assert.throws(() => StudioProject.import(bad));
  const duplicate = p.export(); duplicate.poses.push(duplicate.poses[0]);
  assert.throws(() => StudioProject.import(duplicate));
  const invalid = p.export(); invalid.poses[0].id = "p0";
  assert.throws(() => StudioProject.import(invalid));
});
test("two model projects persist separately and damaged storage is handled", () => {
  const map = new Map(), storage = { getItem: k => map.get(k), setItem: (k, v) => map.set(k, v) };
  const { projects } = loadProjects(storage);
  projects.xarm1s.addPose("A", pose()); projects.learm.addPose("B", pose("learm"));
  assert.equal(saveProjects(storage, projects), true);
  assert.equal(loadProjects(storage).projects.learm.poses[0].name, "B");
  assert.equal(loadProjects(storage).projects.xarm1s.poses[0].name, "A");
  map.set(STORAGE_KEY, "{broken");
  assert.match(loadProjects(storage).warning, /could not be loaded/);
  assert.equal(map.get(STORAGE_KEY), "{broken");
  assert.equal(saveProjects({ setItem() { throw Error("quota"); } }, projects), false);
});
