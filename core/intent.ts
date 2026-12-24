import type { Level } from "./model";
export function blockPopup(
  level: Level,
  activated: boolean,
  explicit: boolean,
  external: boolean,
  allowed: boolean,
) {
  if (allowed || explicit) return false;
  if (!activated) return true;
  return external && level !== "soft";
}
