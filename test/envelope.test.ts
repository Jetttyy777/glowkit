import { describe, expect, it } from "vitest";
import { Envelope, IDLE_ENERGY, PULSE_MAX, type BeatFrame } from "../src/envelope";
import { kickDetector, syntheticBeat } from "../src/audio/index";

const frame = (kicks: number, kickStrength = 1, energy = 0.6, low = 0.5): BeatFrame => ({ energy, low, kicks, kickStrength });

/** Steps `env` for `ms` in 1000/60 ms frames from `t0`; returns the end time. */
function run(env: Envelope, t0: number, ms: number, onStep?: (t: number) => void): number {
  const dt = 1000 / 60;
  let t = t0;
  for (let i = 0; i < Math.round(ms / dt); i++) {
    t += dt;
    env.step(t, dt, 0.5);
    onStep?.(t);
  }
  return t;
}

describe("Envelope", () => {
  it("starts idle and stale", () => {
    const env = new Envelope(0, 0);
    env.step(1000, 16, 0.5);
    expect(env.stale).toBe(true);
    expect(env.energy).toBeCloseTo(IDLE_ENERGY, 5);
    expect(env.pulse).toBe(0);
    expect(env.kickCount).toBe(0);
  });

  it("takes the first frame's kick counter as a baseline", () => {
    const env = new Envelope(0, 0);
    env.consume(frame(41), 0);
    expect(env.kickCount).toBe(0);
    expect(env.pulseTarget).toBe(0);
    env.consume(frame(42), 16);
    expect(env.kickCount).toBe(1);
    expect(env.pulseTarget).toBeCloseTo(1, 5);
  });

  it("fires at most two kicks per frame and treats a lower counter as a new baseline", () => {
    const env = new Envelope(0, 0);
    env.consume(frame(0), 0);
    env.consume(frame(9), 16);
    expect(env.kickCount).toBe(2);
    env.consume(frame(3), 32); // detector was recreated
    expect(env.kickCount).toBe(2);
    env.consume(frame(4), 48);
    expect(env.kickCount).toBe(3);
  });

  it("eases the pulse up fast and lets it decay with a ~165-215 ms half-life", () => {
    const env = new Envelope(0, 0);
    env.fire(1);
    let peakAt = -1;
    let peak = 0;
    let halfAt = -1;
    const t0 = 0;
    run(env, t0, 1200, (t) => {
      if (env.pulse > peak) {
        peak = env.pulse;
        peakAt = t;
      } else if (halfAt < 0 && peak > 0 && env.pulse < peak / 2) halfAt = t;
    });
    expect(peak).toBeGreaterThan(0.8);
    expect(peakAt).toBeLessThan(80);
    expect(halfAt - peakAt).toBeGreaterThan(120);
    expect(halfAt - peakAt).toBeLessThan(260);
    expect(env.pulse).toBeLessThan(0.01);
  });

  it("scales the hit with kick strength and caps stacked kicks", () => {
    const soft = new Envelope(0, 0);
    soft.fire(0);
    expect(soft.pulseTarget).toBeCloseTo(0.4, 5);
    const hard = new Envelope(0, 0);
    for (let i = 0; i < 20; i++) hard.fire(1);
    expect(hard.pulseTarget).toBeCloseTo(PULSE_MAX, 5);
    expect(hard.kickCount).toBe(20);
  });

  it("follows loudness while frames arrive and falls back to idle when they stop", () => {
    const env = new Envelope(0, 0);
    let t = 0;
    for (let i = 0; i < 120; i++) {
      t += 16;
      env.consume(frame(0, 1, 0.9, 0.7), t);
      env.step(t, 16, 0.5);
    }
    expect(env.stale).toBe(false);
    expect(env.energy).toBeGreaterThan(0.85);
    expect(env.low).toBeGreaterThan(0.65);
    run(env, t, 6000);
    expect(env.stale).toBe(true);
    expect(env.energy).toBeLessThan(IDLE_ENERGY + 0.05);
    expect(env.low).toBeLessThan(0.01);
  });

  it("moves flow and drift faster on a kick", () => {
    const quiet = new Envelope(0, 0);
    const kicked = new Envelope(0, 0);
    kicked.fire(1);
    run(quiet, 0, 300);
    run(kicked, 0, 300);
    expect(kicked.flow).toBeGreaterThan(quiet.flow);
    expect(kicked.drift).toBeGreaterThan(quiet.drift);
  });

  it("lets an override pin the pulse, and rest() clears the kick envelope", () => {
    const env = new Envelope(0, 0);
    env.override = 0.7;
    run(env, 0, 100);
    expect(env.pulse).toBe(0.7);
    env.override = null;
    env.fire(1);
    run(env, 100, 50);
    expect(env.pulse).toBeGreaterThan(0.5);
    env.rest();
    expect(env.pulse).toBe(0);
  });

  it("applies a style's tune (a longer decay keeps the pulse up longer)", () => {
    const a = new Envelope(0, 0);
    const b = new Envelope(0, 0);
    b.setTune({ decayScale: 2 });
    a.fire(1);
    b.fire(1);
    run(a, 0, 300);
    run(b, 0, 300);
    expect(b.pulse).toBeGreaterThan(a.pulse);
  });
});

describe("syntheticBeat", () => {
  it("kicks on time with a bar accent", () => {
    const beat = syntheticBeat(120);
    let f = beat.step(0);
    for (let i = 0; i < 600; i++) f = beat.step(1000 / 60);
    // 10 s at 120 bpm, first kick at 300 ms: 20 kicks
    expect(f.kicks).toBe(20);
    expect(f.energy).toBeGreaterThan(0);
    expect(f.energy).toBeLessThanOrEqual(1);
    const one = syntheticBeat(120);
    expect(one.step(300).kickStrength).toBe(1);
    expect(one.step(500).kickStrength).toBe(0.7);
  });
});

describe("kickDetector", () => {
  it("stays quiet on a steady band and fires on clear hits", () => {
    const detect = kickDetector();
    let fired = 0;
    for (let i = 0; i < 120; i++) if (detect(0.3 + 0.01 * Math.sin(i), i * 16) > 0) fired++;
    expect(fired).toBe(0);
    let hits = 0;
    for (let i = 120; i < 600; i++) {
      const low = i % 30 === 0 ? 0.95 : 0.3 + 0.01 * Math.sin(i);
      if (detect(low, i * 16) > 0) hits++;
    }
    expect(hits).toBe(16);
  });
});
