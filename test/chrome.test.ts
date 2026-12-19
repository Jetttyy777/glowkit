import { test } from "vitest";
import assert from "node:assert/strict";
import { dropNow, groove } from "../src/kit/chrome";
import type { Kit2Ctx } from "../src/kit/kit2";
import type { LightRenderState } from "../src/kit/types";

const HIST = 64;
function hist(samples: number[]) {
  const h = new Float32Array(HIST);
  samples.forEach((v, i) => (h[i % HIST] = v));
  return { h, n: samples.length };
}
const fill = (n: number, v: number) => Array.from({ length: n }, () => v);

test("dropNow: a jump from a quiet stretch is a drop", () => {
  const { h, n } = hist([...fill(40, 0.3), ...fill(4, 0.85)]);
  assert.equal(dropNow(h, n), true);
});

test("dropNow: steady loud, a gentle rise, or too little history is not", () => {
  let x = hist(fill(60, 0.85));
  assert.equal(dropNow(x.h, x.n), false);
  x = hist([...fill(40, 0.55), ...fill(4, 0.68)]);
  assert.equal(dropNow(x.h, x.n), false, "a rise of 0.13 is just the song building");
  x = hist([...fill(20, 0.3), ...fill(4, 0.9)]);
  assert.equal(dropNow(x.h, x.n), false, "under 8 s of history");
  // the ring buffer wraps: same answer after many samples
  x = hist([...fill(200, 0.3), ...fill(4, 0.85)]);
  assert.equal(dropNow(x.h, x.n), true);
});

const ctx = (): Kit2Ctx => ({ t: 0, mt: 0, ring: true, len: 1000, width: 400, height: 100, aux: new Float32Array(4) });
const state = (timeMs: number, energy: number, kickCount: number) =>
  ({ timeMs, energy, kickCount, intensity: 1 }) as LightRenderState;

test("groove: half-time snare, kick phase, one drop on a kick, no second drop within 20 s", () => {
  const c = ctx();
  let kicks = 0;
  let drops = 0;
  let lastDropAge = 99;
  let snares = 0;
  let lastSnare = 99;
  for (let t = 0; t < 60000; t += 16) {
    // a kick every 500 ms; quiet for 10 s, then loud
    if (t > 0 && t % 496 === 0) kicks++;
    const e = t < 10000 ? 0.3 : 0.85;
    groove(state(t, e, kicks), 16, c);
    if (c.aux[0] < lastDropAge) drops++;
    lastDropAge = c.aux[0];
    if (c.aux[2] < lastSnare) snares++;
    lastSnare = c.aux[2];
    assert.ok(c.aux[1] >= 0 && c.aux[1] <= 4);
  }
  assert.equal(drops, 1, "one drop: the energy stays up afterwards");
  assert.ok(snares > 20 && snares < 35, `a snare every 4th kick (${snares} for ${kicks} kicks)`);
  assert.ok(Math.abs(c.aux[3] - kicks) < 1, "the eased kick count catches up");
});

test("groove: at rest the history clears, so a song restart can't fire a stale drop", () => {
  const c = ctx();
  for (let t = 0; t < 12000; t += 16) groove(state(t, 0.3, 0), 16, c);
  for (let t = 12000; t < 14000; t += 16) groove({ ...state(t, 0, 0), intensity: 0 }, 16, c);
  for (let t = 14000; t < 16000; t += 16) groove(state(t, 0.9, 0), 16, c);
  assert.ok(c.aux[0] > 50, "no drop without 8 s of fresh history");
});
