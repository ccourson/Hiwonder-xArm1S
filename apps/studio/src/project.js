import { getProfile, protocol, XArmError } from "../../../libraries/javascript/src/index.js";

export const PROJECT_FORMAT = "xarm-studio-project";
export const PROJECT_VERSION = 1;
export const MAX_POSES = 200;
export const MAX_STEPS = 500;
export const STORAGE_KEY = "xarm-studio.projects.v1";

function require(condition, code, message) {
  if (!condition) throw new XArmError(code, message);
}
const copy = value => JSON.parse(JSON.stringify(value));

export function defaultTargets(model) {
  const profile = getProfile(model);
  return profile.servoIds.map(id => {
    const [min, max] = profile.nominalRawPositionRanges[id];
    return { id, position: Math.round((min + max) / 2) };
  });
}

export function validateTargets(model, positions, { all = true } = {}) {
  require(Array.isArray(positions) && Array.from(positions).every(p => p && typeof p === "object"),
    "invalid-pose", "Provide valid servo position records.");
  const profile = getProfile(model);
  const targets = Array.from(positions, ({ id, position }) => ({ id, position }));
  const ids = protocol.validateIds(targets.map(p => p.id), model);
  if (all) require(ids.length === profile.servoIds.length,
    "incomplete-pose", "A pose must contain all six servo positions.");
  for (const p of targets) protocol.validatePosition(p.id, p.position, model);
  return targets.sort((a, b) => a.id - b.id);
}
export function validateDuration(durationMs) {
  require(Number.isInteger(durationMs) && durationMs >= 1 && durationMs <= 65535,
    "invalid-duration", "Duration must be an integer from 1 to 65535 ms.");
  return durationMs;
}
function cleanName(name) {
  require(typeof name === "string", "invalid-name", "Enter a pose name.");
  const cleaned = name.trim();
  require(cleaned.length > 0 && cleaned.length <= 80,
    "invalid-name", "Pose names must contain 1–80 characters.");
  return cleaned;
}
function validId(id, prefix) {
  return typeof id === "string" && new RegExp("^" + prefix + "[1-9]\\d{0,8}$").test(id);
}

/** A model-specific, validated project. Importing or editing never sends commands. */
export class StudioProject {
  #model;
  #poses = [];
  #steps = [];
  #next = 1;
  constructor(model) { getProfile(model); this.#model = model; }
  get model() { return this.#model; }
  get poses() { return copy(this.#poses); }
  get steps() { return copy(this.#steps); }

  #newId(prefix) {
    require(this.#next <= 999999999, "id-limit", "Project ID limit reached.");
    while ([...this.#poses, ...this.#steps].some(item => item.id === prefix + this.#next)) this.#next++;
    return prefix + this.#next++;
  }
  #pose(id) {
    const pose = this.#poses.find(item => item.id === id);
    require(pose, "unknown-pose", "Select a saved pose.");
    return pose;
  }
  #step(id) {
    const step = this.#steps.find(item => item.id === id);
    require(step, "unknown-step", "Select a sequence step.");
    return step;
  }
  #uniqueName(name, except) {
    require(!this.#poses.some(p => p.id !== except && p.name.toLowerCase() === name.toLowerCase()),
      "duplicate-name", "A pose with that name already exists.");
  }
  getPose(id) { return copy(this.#pose(id)); }

  addPose(name, positions) {
    require(this.#poses.length < MAX_POSES, "pose-limit", "Project pose limit reached.");
    name = cleanName(name);
    this.#uniqueName(name);
    const checked = validateTargets(this.#model, positions);
    const pose = { id: this.#newId("p"), name, positions: checked };
    this.#poses.push(pose);
    return copy(pose);
  }
  renamePose(id, name) {
    const pose = this.#pose(id);
    name = cleanName(name);
    this.#uniqueName(name, id);
    pose.name = name;
  }
  replacePose(id, positions) {
    const pose = this.#pose(id);
    pose.positions = validateTargets(this.#model, positions);
  }
  deletePose(id) {
    this.#pose(id);
    require(!this.#steps.some(step => step.poseId === id), "pose-in-use",
      "Remove this pose from the sequence before deleting it.");
    this.#poses = this.#poses.filter(p => p.id !== id);
  }
  addStep(poseId, durationMs) {
    require(this.#steps.length < MAX_STEPS, "step-limit", "Sequence step limit reached.");
    this.#pose(poseId);
    const duration = validateDuration(durationMs);
    const step = { id: this.#newId("s"), poseId, durationMs: duration };
    this.#steps.push(step);
    return copy(step);
  }
  setStepDuration(id, durationMs) { this.#step(id).durationMs = validateDuration(durationMs); }
  moveStep(id, direction) {
    require(direction === -1 || direction === 1, "invalid-direction");
    const step = this.#step(id);
    const index = this.#steps.indexOf(step);
    const next = index + direction;
    if (next >= 0 && next < this.#steps.length) {
      [this.#steps[index], this.#steps[next]] = [this.#steps[next], this.#steps[index]];
    }
  }
  deleteStep(id) { this.#step(id); this.#steps = this.#steps.filter(s => s.id !== id); }

  playback() {
    return this.#steps.map(step => {
      const pose = this.#pose(step.poseId);
      return { id: step.id, name: pose.name, positions: copy(pose.positions), durationMs: step.durationMs };
    });
  }

  export() {
    return { format: PROJECT_FORMAT, version: PROJECT_VERSION, model: this.#model,
      poses: this.poses, steps: this.steps };
  }
  static import(data, expectedModel) {
    require(data && typeof data === "object" && data.format === PROJECT_FORMAT &&
      data.version === PROJECT_VERSION, "invalid-project", "Not a supported xArm Studio project.");
    getProfile(data.model);
    require(expectedModel === undefined || expectedModel === data.model, "model-mismatch",
      "Select the project's robot model before importing.");
    require(Array.isArray(data.poses) && data.poses.length <= MAX_POSES &&
      Array.isArray(data.steps) && data.steps.length <= MAX_STEPS,
      "invalid-project", "Invalid project lists or size.");
    const project = new StudioProject(data.model);
    const ids = new Set();
    const names = new Set();
    for (const pose of data.poses) {
      require(pose && validId(pose.id, "p") && !ids.has(pose.id), "invalid-project", "Invalid or duplicate pose ID.");
      const name = cleanName(pose.name);
      require(!names.has(name.toLowerCase()), "duplicate-name", "Duplicate pose name.");
      ids.add(pose.id);
      names.add(name.toLowerCase());
      project.#poses.push({ id: pose.id, name, positions: validateTargets(data.model, pose.positions) });
    }
    for (const step of data.steps) {
      require(step && validId(step.id, "s") && !ids.has(step.id), "invalid-project", "Invalid or duplicate step ID.");
      project.#pose(step.poseId);
      ids.add(step.id);
      project.#steps.push({ id: step.id, poseId: step.poseId, durationMs: validateDuration(step.durationMs) });
    }
    // ID allocation is independent from imported ordering.
    return project;
  }
}

export function loadProjects(storage) {
  const projects = { xarm1s: new StudioProject("xarm1s"), learm: new StudioProject("learm") };
  if (!storage) return { projects, warning: "Browser storage is unavailable. Export projects to keep them." };
  try {
    const text = storage.getItem(STORAGE_KEY);
    if (!text) return { projects, warning: "" };
    const data = JSON.parse(text);
    const restored = {};
    for (const model of Object.keys(projects)) {
      restored[model] = data[model] ? StudioProject.import(data[model], model) : projects[model];
    }
    return { projects: restored, warning: "" };
  } catch {
    return { projects, warning: "Saved project data could not be loaded. Export new work before closing; existing storage is not changed until you edit a project." };
  }
}

export function saveProjects(storage, projects) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(
      Object.entries(projects).map(([model, project]) => [model, project.export()]))));
    return true;
  } catch { return false; }
}
