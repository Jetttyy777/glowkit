import { describe, expect, it } from "vitest";
import { Loop, type LoopEnv } from "../src/loop";

function fakeEnv() {
  let next = 1;
  const pending = new Map<number, (t: number) => void>();
  const env: LoopEnv & { hiddenNow: boolean; flush(t: number): void; pending: number } = {
    hiddenNow: false,
    request(cb) {
      const id = next++;
      pending.set(id, cb);
      return id;
    },
    cancel(id) {
      pending.delete(id);
    },
    hidden() {
      return env.hiddenNow;
    },
    flush(t) {
      const cbs = [...pending.values()];
      pending.clear();
      for (const cb of cbs) cb(t);
    },
    get pending() {
      return pending.size;
    },
  };
  return env;
}

describe("Loop", () => {
  it("runs while the goal is on and rests once settled after it goes off", () => {
    const env = fakeEnv();
    let fade = 0;
    const why: string[] = [];
    const loop = new Loop(
      {
        frame: (_t, dt) => {
          fade = loop.goal ? 1 : Math.max(0, fade - dt / 100);
        },
        settled: () => fade === 0,
        stopped: (w) => why.push(w),
      },
      env,
    );
    expect(env.pending).toBe(0);
    loop.setGoal(true);
    for (let t = 16; t < 200; t += 16) env.flush(t);
    expect(loop.running).toBe(true);
    expect(fade).toBe(1);
    loop.setGoal(false);
    for (let t = 200; t < 600; t += 16) env.flush(t);
    expect(loop.running).toBe(false);
    expect(env.pending).toBe(0); // no rAF at rest
    expect(why).toEqual(["rest"]);
  });

  it("stops while the page is hidden and resumes when it comes back", () => {
    const env = fakeEnv();
    const loop = new Loop({ frame() {}, settled: () => true }, env);
    loop.setGoal(true);
    env.flush(16);
    env.hiddenNow = true;
    loop.visibilityChanged();
    expect(loop.running).toBe(false);
    expect(env.pending).toBe(0);
    env.hiddenNow = false;
    loop.visibilityChanged();
    expect(loop.running).toBe(true);
  });

  it("caps the frame rate", () => {
    const env = fakeEnv();
    let frames = 0;
    const loop = new Loop({ frame: () => frames++, settled: () => false }, env);
    loop.setFrameRate(30);
    loop.setGoal(true);
    for (let t = 1000 / 60; t <= 1000; t += 1000 / 60) env.flush(t);
    expect(frames).toBeGreaterThanOrEqual(29);
    expect(frames).toBeLessThanOrEqual(31);
  });
});
