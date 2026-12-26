// These are conservative first-bench-test software restrictions, NOT
// verified mechanical travel limits or safety-rated protections.
export const PHYSICAL_MOTION_POLICY = Object.freeze({
  maxStep: 20,          // raw xArm1S units (5 degrees on the software scale)
  maxFromArmPosition: 20,
  minDurationMs: 1000,
  maxDurationMs: 5000,
  readbackTolerance: 5,
  settleMs: 150,
});

export function motionAvailability(model, transportMode) {
  if (transportMode === "virtual") return "virtual";
  if (model === "xarm1s" && transportMode === "webhid") return "controlled";
  return "unsupported";
}
