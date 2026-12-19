import { describe, expect, it } from "vitest";
import { PALETTE_SLOTS } from "../src/kit/types";
import { buildTable, crossfade, parseColor, tableOf } from "../src/palette";

describe("palette", () => {
  it("parses hex and sRGB stops to linear RGB", () => {
    expect(parseColor("#ffffff")).toEqual([1, 1, 1]);
    expect(parseColor("#000")).toEqual([0, 0, 0]);
    expect(parseColor([255, 0, 0])).toEqual([1, 0, 0]);
    expect(parseColor("ff0000")).toEqual([1, 0, 0]);
    const g = parseColor("#808080")[0];
    expect(g).toBeGreaterThan(0.2);
    expect(g).toBeLessThan(0.25);
    expect(() => parseColor("red")).toThrow(/not a #rrggbb/);
  });

  it("builds a cyclic table that hits every stop exactly", () => {
    const t = buildTable([
      [1, 0, 0],
      [0, 0, 1],
    ]);
    expect(t.length).toBe(PALETTE_SLOTS * 3);
    expect([t[0], t[1], t[2]]).toEqual([1, 0, 0]);
    const k = (PALETTE_SLOTS / 2) * 3;
    expect([t[k], t[k + 1], t[k + 2]]).toEqual([0, 0, 1]);
  });

  it("fills a single color (or none) evenly", () => {
    const one = tableOf(["#ffffff"]);
    expect(Array.from(one).every((v) => v === 1)).toBe(true);
    const none = buildTable([]);
    expect(Array.from(none).every((v) => v === 1)).toBe(true);
  });

  it("cross-fades from one table to another", () => {
    const a = tableOf(["#000000"]);
    const b = tableOf(["#ffffff"]);
    const out = new Float32Array(a.length);
    expect(crossfade(a, b, 0, out)[0]).toBe(0);
    expect(crossfade(a, b, 0.5, out)[0]).toBeCloseTo(0.5, 5);
    expect(crossfade(a, b, 1, out)[0]).toBe(1);
  });
});
