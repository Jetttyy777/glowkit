import { test } from "vitest";
import assert from "node:assert/strict";
import { buildTable } from "../src/palette";
import { MOON_GLSL, MOON_HOT_GLSL, MOON_HOTN_GLSL, MOON_KEEP, MOON_MIX, MOON_TONE, moonGate } from "../src/kit/moonwhite";

const lin = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2)) as [number, number, number];
const vec = (glsl: string) => glsl.slice(5, -1).split(",").map(Number);
const luma = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

test("silver palettes (grey / black / white covers) keep the old whites exactly", () => {
  // Silver light colors for real grey, tan and black covers.
  const silvers: [number, number, number][][] = [
    [[1, 1, 1], [1, 1, 1], [0.62, 0.62, 0.62], [1, 1, 1]],
    [[1, 0.9495, 0.9199], [1, 0.9657, 0.9455], [0.62, 0.5887, 0.5703], [1, 0.9566, 0.9311]],
    [[1, 0.91, 0.8561], [1, 0.9388, 0.9021], [0.62, 0.5642, 0.5308], [1, 0.9226, 0.8762]],
    [[0.8983, 1, 0.9493], [0.9309, 1, 0.9655], [0.557, 0.62, 0.5885], [0.9126, 1, 0.9564]],
  ];
  for (const s of silvers) assert.equal(moonGate(buildTable(s)), 0);
});

test("colored palettes and the no-cover fallback get the full moonwhite", () => {
  assert.equal(moonGate(buildTable(["#cc1338", "#e6b610", "#0c1946", "#0e3b88"].map(lin))), 1);
  assert.equal(moonGate(buildTable(["#c8a36f", "#ad7d51", "#906039", "#93b3ca"].map(lin))), 1);
  // The no-cover fallback palette: three silvers and a moonglow lavender.
  assert.equal(moonGate(buildTable(["#e6e9ef", "#c4cad6", "#a796ff", "#9aa3b4"].map(lin))), 1);
});

test("lights that keep the plain look never get moonwhite, the rest still do", () => {
  const red = buildTable(["#cc1338", "#e6b610", "#0c1946", "#0e3b88"].map(lin));
  for (const id of ["bars", "beams", "bezel", "fire", "glow", "scope", "stardust"]) assert.equal(moonGate(red, id), 0, id);
  for (const id of ["ember", "marquee", "hearts"]) assert.equal(moonGate(red, id), 1, id);
});

test("the hot white is brightness-matched and cool lavender", () => {
  const hot = vec(MOON_HOT_GLSL);
  assert.ok(Math.abs(luma(hot) - 1) < 2e-3, `luma ${luma(hot)}`);
  const n = vec(MOON_HOTN_GLSL);
  assert.equal(Math.max(...n), 1);
  assert.ok(n[2] > n[0] && n[0] > n[1], "blue > red > green: lavender, not neutral");
  assert.match(MOON_GLSL, /uniform float u_moon;/);
});

test("moonK lifts the old 0.3 core cap to MOON_MIX, proportional near 0, never to 1", () => {
  const P = Number(/pow\(max\(1\.0 - \(k\), 0\.0\), ([0-9.]+)\)/.exec(MOON_GLSL)?.[1]);
  const k = (x: number) => 1 - Math.pow(1 - x, P);
  assert.ok(Math.abs(k(0.3) - MOON_MIX) < 1e-3, `moonK(0.3) = ${k(0.3)}`);
  assert.ok(MOON_MIX > 0.3 && MOON_MIX <= 0.6, "stronger than the old cap, short of cheap white");
  assert.ok(k(0.6) < 0.95 && k(0.01) < 0.01 * P + 1e-6);
  assert.match(MOON_GLSL, /mix\(\(k\), [^;]*u_moon\)/, "silver palette: moonK(k) = k");
  assert.match(MOON_GLSL, /vec3 hotCore\(vec3 c, float k\)/);
});

test("moonTone: only hot light on a colored cover turns moonwhite, silver returns c untouched", () => {
  const [p0, p1, m] = MOON_TONE;
  assert.ok(p0 > 0.5 && p1 > p0, "starts on hot light only (alpha > ~0.4), not the faint skirt");
  assert.ok(m > MOON_MIX && m < 0.9, "stronger than the core mix, never pure white");
  assert.ok(MOON_KEEP > 0 && MOON_KEEP < 1);
  assert.match(MOON_GLSL, /float moonAmt\(float peak\) \{\s*return u_moon \*/, "gated by u_moon");
  assert.match(MOON_GLSL, /if \(m <= 0\.0\) return c;/, "silver palette (m = 0): exactly c");
});
