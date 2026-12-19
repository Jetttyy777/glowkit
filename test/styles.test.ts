import { describe, expect, it } from "vitest";
import { builtinStyles, defineSimpleStyle, defineStyle, findStyle, KIT2_DIM, type LightStyle } from "../src/index";

const IDS = [
  "glow", "hearts", "snow", "fire", "fireworks", "ember", "bars", "marquee", "stardust", "beams", "scope", "bezel",
];

describe("builtinStyles", () => {
  it("lists the 12 styles in order, ids unique", () => {
    expect(builtinStyles.map((s) => s.id)).toEqual(IDS);
    expect(new Set(builtinStyles.map((s) => s.id)).size).toBe(IDS.length);
    expect(Object.isFrozen(builtinStyles)).toBe(true);
  });

  it("gives every style a name, a factory and a well-formed pulse tune", () => {
    for (const s of builtinStyles) {
      expect(s.name.length, s.id).toBeGreaterThan(0);
      expect(typeof s.create, s.id).toBe("function");
      const p = s.pulse ?? {};
      for (const v of Object.values(p)) expect(Number.isFinite(v) && v > 0, s.id).toBe(true);
    }
  });

  it("can be deep-imported one style at a time", async () => {
    for (const id of IDS) {
      const mod = (await import(`../src/styles/${id}.ts`)) as Record<string, LightStyle>;
      expect(mod[id], id).toBe(findStyle(id));
    }
  });
});

describe("findStyle", () => {
  it("finds by id and falls back to the list's first style", () => {
    expect(findStyle("bezel").id).toBe("bezel");
    expect(findStyle("no-such-style").id).toBe("glow");
    const mine: LightStyle = { id: "mine", name: "Mine", create: () => ({ render() {}, resize() {}, dispose() {} }) };
    expect(findStyle("mine", [mine])).toBe(mine);
    expect(findStyle("glow", [mine])).toBe(mine);
    expect(findStyle("x", []).id).toBe("glow");
  });
});

describe("defineStyle / defineSimpleStyle", () => {
  it("makes plain style objects with no global registration", () => {
    const hdr = defineStyle({ id: "my-hdr", name: "My HDR", fs: "void shade(E e) {}", reach: (o) => o.thicknessPx * 4 });
    expect(hdr.id).toBe("my-hdr");
    expect(hdr.pulse).toEqual(KIT2_DIM);
    const tuned = defineStyle({ id: "t", name: "T", fs: "", reach: () => 1, pulse: { attackMs: 30, decayScale: 1.2 } });
    expect(tuned.pulse).toEqual({ ...KIT2_DIM, attackMs: 30, decayScale: 1.2 });
    const simple = defineSimpleStyle({ id: "my-simple", name: "My simple", fs: "void shade(E e) {}", reach: () => 10 });
    expect(simple.id).toBe("my-simple");
    expect(findStyle("my-hdr").id).toBe("glow"); // not registered anywhere
  });
});
