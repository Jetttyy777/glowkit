// Palette table: the light's color stops -> a PALETTE_SLOTS x RGB linear table that every style
// samples, plus color parsing and the cross-fade between two tables.

import { PALETTE_SLOTS } from "./kit/types";

export type Rgb = [number, number, number];
/** "#rrggbb" / "#rgb", or sRGB 0..255 as [r, g, b]. */
export type ColorInput = string | readonly [number, number, number];

/** Silver, moonglow violet and ice blue: the light shown when no colors are given. */
export const DEFAULT_COLORS: readonly ColorInput[] = ["#dfe6f2", "#a898ff", "#6fc8ff"];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Cyclic gradient through `colors` (linear RGB 0..1), sampled into PALETTE_SLOTS slots
 *  (smoothstep between stops). */
export function buildTable(colors: Rgb[], out: Float32Array = new Float32Array(PALETTE_SLOTS * 3)): Float32Array {
  const list = colors.length ? colors : [[1, 1, 1] as Rgb];
  const n = list.length;
  for (let k = 0; k < PALETTE_SLOTS; k++) {
    const pos = (k * n) / PALETTE_SLOTS;
    const i = Math.floor(pos) % n;
    const j = (i + 1) % n;
    const c = mix(list[i], list[j], smooth(pos - Math.floor(pos)));
    out[k * 3] = c[0];
    out[k * 3 + 1] = c[1];
    out[k * 3 + 2] = c[2];
  }
  return out;
}

const toLinear = (v: number) => Math.pow(Math.min(255, Math.max(0, v)) / 255, 2.2);

/** One color to linear RGB 0..1. Throws on a string that isn't #rgb / #rrggbb. */
export function parseColor(c: ColorInput): Rgb {
  if (typeof c !== "string") return [toLinear(c[0]), toLinear(c[1]), toLinear(c[2])];
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) throw new Error(`glowkit: "${c}" is not a #rrggbb color`);
  const h = m[1].length === 3 ? m[1].replace(/./g, (x) => x + x) : m[1];
  return [toLinear(parseInt(h.slice(0, 2), 16)), toLinear(parseInt(h.slice(2, 4), 16)), toLinear(parseInt(h.slice(4, 6), 16))];
}

/** Colors (hex / sRGB) straight to a palette table. */
export const tableOf = (colors: readonly ColorInput[], out?: Float32Array): Float32Array =>
  buildTable(colors.map(parseColor), out);

/** Eases `cur` from `from` to `to` (smoothstep) at progress `t` 0..1. */
export function crossfade(from: Float32Array, to: Float32Array, t: number, cur: Float32Array): Float32Array {
  const k = smooth(Math.min(1, Math.max(0, t)));
  for (let i = 0; i < cur.length; i++) cur[i] = from[i] + (to[i] - from[i]) * k;
  return cur;
}
