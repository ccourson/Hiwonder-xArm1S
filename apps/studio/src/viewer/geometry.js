import { getProfile } from "../../../../libraries/javascript/src/index.js";
import { validateTargets } from "../project.js";

// This is an original schematic model in arbitrary display units, NOT a
// measured CAD model, physical calibration, or collision/safety estimator.
export const ROLES = Object.freeze(["base", "shoulder", "elbow", "pitch", "roll", "gripper"]);
export const ROLE_LABELS = Object.freeze({
  base: "Base yaw", shoulder: "Shoulder", elbow: "Elbow",
  pitch: "Wrist pitch", roll: "Wrist roll", gripper: "Gripper",
});
const defaults = {
  xarm1s: { baseRadius: .76, pedestal: .63, upper: 1.48, forearm: 1.25, wrist: .48,
    jaw: .64, motor: .28, width: .56,
    colors: { base: "#344653", link: "#535e6a", motor: "#263743", cap: "#8f9ea9", accent: "#9dafbd", finger: "#84939d", pad: "#263643" } },
  learm: { baseRadius: .70, pedestal: .58, upper: 1.42, forearm: 1.17, wrist: .48,
    jaw: .58, motor: .25, width: .49,
    colors: { base: "#7e929e", link: "#c0c9ce", motor: "#3a6281", cap: "#90b5ce", accent: "#506f88", finger: "#c5cdd2", pad: "#35424c" } },
};
// Servo mapping confirmed by the project maintainer. xArm1S is vertical
// with a half-open gripper when all six raw positions are 500.
// LeArm's neutral angles remain illustrative until verified.
const nominalIds = [6, 5, 4, 3, 2, 1];
const neutralAngles = {
  xarm1s: [0, 0, 0, 0, 0, 24],
  learm: [0, 24, 55, -24, 0, 18],
};

export function defaultCalibration(model) {
  const profile = getProfile(model), d = defaults[model];
  return {
    model,
    lengths: { upper: d.upper, forearm: d.forearm, wrist: d.wrist },
    joints: ROLES.map((role, i) => {
      const id = nominalIds[i], [min, max] = profile.nominalRawPositionRanges[id];
      return { role, id, center: Math.round((min + max) / 2), direction: 1,
        scale: role === "gripper" ? (model === "xarm1s" ? 48 : 44) / (max - min) : model === "xarm1s" ? .25 : 180 / (max - min),
        offset: neutralAngles[model][i] };
    }),
  };
}
function require(ok, message) { if (!ok) throw new Error(message); }
const inRange = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const rad = angle => angle * Math.PI / 180;

export function validateCalibration(model, data) {
  const profile = getProfile(model);
  require(data && data.model === model && Array.isArray(data.joints) && data.joints.length === 6,
    "Calibration must contain the six roles for the selected model.");
  const lengths = {};
  for (const name of ["upper", "forearm", "wrist"]) {
    const value = data.lengths?.[name];
    require(inRange(value, .2, 3), "Link lengths must be between 0.2 and 3 display units.");
    lengths[name] = value;
  }
  const ids = new Set();
  const joints = ROLES.map(role => {
    const joint = data.joints.find(j => j?.role === role);
    const name = ROLE_LABELS[role];
    require(joint && profile.servoIds.includes(joint.id) && !ids.has(joint.id),
      "Each role needs a different valid servo ID.");
    ids.add(joint.id);
    const [min, max] = profile.nominalRawPositionRanges[joint.id];
    require(Number.isInteger(joint.center) && inRange(joint.center, min, max), name + ": center must be inside the servo's raw range.");
    require(joint.direction === 1 || joint.direction === -1, name + ": direction must be +1 or -1.");
    require(inRange(joint.scale, .001, 1), name + ": scale must be 0.001–1 degree per raw unit.");
    require(inRange(joint.offset, -180, 180), name + ": offset must be −180–180 degrees.");
    return { role, id: joint.id, center: joint.center, direction: joint.direction, scale: joint.scale, offset: joint.offset };
  });
  return { model, lengths, joints };
}
export const CALIBRATION_KEY = "xarm-studio.viewer-calibration.v1";
export function loadCalibrations(storage) {
  const calibrations = { xarm1s: defaultCalibration("xarm1s"), learm: defaultCalibration("learm") };
  let warning = "";
  if (!storage) return { calibrations, warning: "Display calibration can be edited for this session only." };
  try {
    const raw = storage.getItem(CALIBRATION_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      for (const model of Object.keys(calibrations)) {
        if (data[model] !== undefined) {
          try { calibrations[model] = validateCalibration(model, data[model]); }
          catch { warning = "Invalid saved display calibration; defaults restored for that model."; }
        }
      }
    }
  } catch { warning = "Display calibration could not be loaded; defaults restored."; }
  return { calibrations, warning };
}
export function saveCalibrations(storage, calibrations) {
  if (!storage) return false;
  try {
    storage.setItem(CALIBRATION_KEY, JSON.stringify(Object.fromEntries(
      Object.entries(calibrations).map(([model, data]) => [model, validateCalibration(model, data)]))));
    return true;
  } catch { return false; }
}

// Rigid transforms are column-major: world basis vectors and translation.
const I = () => ({ x: [1,0,0], y: [0,1,0], z: [0,0,1], t: [0,0,0] });
export const add = (a, b) => a.map((v,i) => v + b[i]);
export const sub = (a, b) => a.map((v,i) => v - b[i]);
export const mul = (a, k) => a.map(v => v * k);
export const dot = (a, b) => a.reduce((sum,v,i) => sum + v*b[i], 0);
export const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
export const norm = a => Math.hypot(...a);
export const unit = a => { const n = norm(a); return n ? mul(a,1/n) : [0,0,0]; };
const vector = (m,p) => add(add(mul(m.x,p[0]),mul(m.y,p[1])),mul(m.z,p[2]));
const point = (m,p) => add(m.t,vector(m,p));
const compose = (a,b) => ({ x:vector(a,b.x), y:vector(a,b.y), z:vector(a,b.z), t:point(a,b.t) });
const translate = (m,x,y,z) => compose(m,{ ...I(), t:[x,y,z] });
const rotateX = (m,a) => { const c=Math.cos(a),s=Math.sin(a); return compose(m,{...I(),y:[0,c,s],z:[0,-s,c]}); };
const rotateY = (m,a) => { const c=Math.cos(a),s=Math.sin(a); return compose(m,{...I(),x:[c,0,-s],z:[s,0,c]}); };
const rotateZ = (m,a) => { const c=Math.cos(a),s=Math.sin(a); return compose(m,{...I(),x:[c,s,0],y:[-s,c,0]}); };

// Meshes are convex solids assembled in world coordinates. Flat faces receive
// lighting in the renderer. Neither mesh intersections nor loads are computed.
function box(mesh, frame, center, dimensions, color, role) {
  const [x,y,z] = dimensions.map(v => v/2);
  const vertices = [[-x,-y,-z],[x,-y,-z],[x,y,-z],[-x,y,-z],[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]]
    .map(v => point(frame,add(v,center)));
  mesh.push({vertices, faces:[[0,3,2,1],[4,5,6,7],[0,1,5,4],[3,7,6,2],[0,4,7,3],[1,2,6,5]],color,role});
}
function cylinder(mesh, frame, center, radius, length, color, role, axis = "y", segments = 16) {
  let m = translate(frame,...center);
  if (axis === "x") m = rotateZ(m,-Math.PI/2);
  if (axis === "z") m = rotateX(m,Math.PI/2);
  const vertices = [];
  for (const y of [-length/2,length/2]) for (let i=0;i<segments;i++) {
    const a=2*Math.PI*i/segments;
    vertices.push(point(m,[radius*Math.cos(a),y,radius*Math.sin(a)]));
  }
  const faces = [
    Array.from({length:segments},(_,i)=>i),
    Array.from({length:segments},(_,i)=>2*segments-1-i),
  ];
  for (let i=0;i<segments;i++) {
    const j=(i+1)%segments;
    faces.push([i,segments+i,segments+j,j]);
  }
  mesh.push({vertices,faces,color,role});
}

export function buildRobot(model, positions, calibration = defaultCalibration(model)) {
  const config = validateCalibration(model,calibration);
  const raw = new Map(validateTargets(model,positions).map(p=>[p.id,p.position]));
  const { baseRadius:r,pedestal:h,jaw,motor:m,width:w,colors:c } = defaults[model];
  const {upper:u,forearm:f,wrist:k} = config.lengths;
  const mesh=[],joints=[];
  const mapped = Object.fromEntries(config.joints.map(j=>[j.role,{...j,raw:raw.get(j.id),
    angle:j.offset+(raw.get(j.id)-j.center)*j.direction*j.scale}]));
  const angle = role => rad(mapped[role].angle);
  const mark = (role,frame) => joints.push({ ...mapped[role],position:[...frame.t] });
  const root = I();
  // Stationary foot and rotating turret.
  cylinder(mesh,root,[0,.09,0],r,.18,c.base,"base","y",24);
  cylinder(mesh,root,[0,.21,0],r*.82,.08,c.cap,"base","y",24);
  const base = rotateY(translate(root,0,.29,0),angle("base"));
  mark("base",base);
  cylinder(mesh,base,[0,0,0],r*.68,.16,c.motor,"base","y",24);
  box(mesh,base,[0,(h-.37)/2+.09,0],[w*.85,h-.37,w*.76],c.link,"base");

  const joint = (frame,role) => {
    cylinder(mesh,frame,[0,0,0],m,w,c.motor,role,"x");
    for (const sign of [-1,1]) {
      cylinder(mesh,frame,[sign*(w/2+.035),0,0],m*.72,.065,c.cap,role,"x");
      cylinder(mesh,frame,[sign*(w/2+.079),0,0],m*.32,.025,c.motor,role,"x");
    }
  };
  const link = (frame,length,role,width=w) => {
    // Two metal side plates and a central spar, with open ends.
    for (const sign of [-1,1]) box(mesh,frame,[sign*width*.39,length/2,0],[width*.16,length*.84,m*1.35],c.link,role);
    box(mesh,frame,[0,length/2,0],[width*.61,length*.62,m*.48],c.accent,role);
    for (const y of [length*.18,length*.82]) box(mesh,frame,[0,y,0],[width*.8,.09,m*1.35],c.cap,role);
  };
  const shoulder = rotateX(translate(base,0,h-.29,0),angle("shoulder"));
  mark("shoulder",shoulder); joint(shoulder,"shoulder"); link(shoulder,u,"shoulder");
  const elbow = rotateX(translate(shoulder,0,u,0),angle("elbow"));
  mark("elbow",elbow); joint(elbow,"elbow"); link(elbow,f,"elbow",w*.91);
  const pitch = rotateX(translate(elbow,0,f,0),angle("pitch"));
  mark("pitch",pitch); joint(pitch,"pitch");
  box(mesh,pitch,[0,k*.48,0],[w*.68,k*.87,m*1.3],c.link,"pitch");
  const roll = rotateY(translate(pitch,0,k,0),angle("roll"));
  mark("roll",roll);
  cylinder(mesh,roll,[0,.04,0],w*.39,.20,c.motor,"roll");
  cylinder(mesh,roll,[0,.15,0],w*.45,.07,c.cap,"roll");
  const grip = translate(roll,0,.24,0);
  mark("gripper",grip);
  box(mesh,grip,[0,0,0],[w*.98,.20,m*1.35],c.motor,"gripper");
  // Display-only jaw opening. Stops shown here are not physical limits.
  const opening = rad(clamp(mapped.gripper.angle,0,48));
  const tips = [];
  for (const sign of [-1,1]) {
    const finger = rotateZ(translate(grip,sign*w*.33,.055,0),-sign*opening);
    box(mesh,finger,[0,jaw*.30,0],[w*.19,jaw*.60,m*.83],c.finger,"gripper");
    const tip = rotateZ(translate(finger,0,jaw*.59,0),sign*opening*.65);
    box(mesh,tip,[0,jaw*.19,0],[w*.19,jaw*.39,m*.83],c.finger,"gripper");
    box(mesh,tip,[-sign*w*.105,jaw*.28,0],[w*.055,jaw*.23,m*.9],c.pad,"gripper");
    tips.push(point(tip,[0,jaw*.385,0]));
  }
  return { model, mesh, joints, tip:mul(add(tips[0],tips[1]),.5), jawTips:tips,
    extent:h+u+f+k+jaw+.45 };
}
