// The protocol profiles, not a second set of hand-maintained constants,
// are the source of truth. Serve the repository root for browser use.
import xarm1s from "../../../protocol/profiles/xarm1s.json" with { type: "json" };
import learm from "../../../protocol/profiles/learm.json" with { type: "json" };
import { require } from "./errors.js";

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const PROFILES = deepFreeze({ xarm1s, learm });

export function getProfile(model) {
  require(typeof model === "string" && Object.hasOwn(PROFILES, model),
    "unknown-model", "Select either xarm1s or learm explicitly.");
  return PROFILES[model];
}
