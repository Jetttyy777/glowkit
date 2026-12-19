// The built-in styles, in their canonical order. No global registry: a style is a plain object,
// so pass any list (this one, a subset, or your own defineStyle() results) wherever a lookup
// table is wanted. Import a single style from "glowkit/styles/<id>" to ship only that one.
import type { LightStyle } from "../kit/types";
import { glow } from "./glow";
import { hearts } from "./hearts";
import { snow } from "./snow";
import { fire } from "./fire";
import { fireworks } from "./fireworks";
import { ember } from "./ember";
import { bars } from "./bars";
import { marquee } from "./marquee";
import { stardust } from "./stardust";
import { beams } from "./beams";
import { scope } from "./scope";
import { bezel } from "./bezel";

export {
  glow,
  hearts,
  snow,
  fire,
  fireworks,
  ember,
  bars,
  marquee,
  stardust,
  beams,
  scope,
  bezel,
};

export const builtinStyles: readonly LightStyle[] = Object.freeze([
  glow, // "glow": default album glow
  hearts, // "hearts": hearts rising off the edge, beating on the kick
  snow, // "snow": flakes drifting along the edge
  fire, // "fire": flames licking up from the edge
  fireworks, // "fireworks": a burst on every kick
  ember, // "ember": a smouldering seam, kicks flare a spot and spit sparks
  bars, // "bars": LED equalizer bars
  marquee, // "marquee": theater bulbs chasing on the beat
  stardust, // "stardust": twinkling stars with glints
  beams, // "beams": swaying stage-light cones
  scope, // "scope": heart-monitor trace with a spike per kick
  bezel, // "bezel": a polished dark-chrome bevel with one horizon line of light
]);

/** The default style ("glow"). */
export const defaultStyle: LightStyle = glow;

/** The style with this id in `list` (default: the built-ins). An unknown id falls back to the
 *  list's first style, or "glow" for an empty list, so a stale saved id never blanks the light. */
export function findStyle(id: string, list: readonly LightStyle[] = builtinStyles): LightStyle {
  return list.find((s) => s.id === id) ?? list[0] ?? glow;
}
