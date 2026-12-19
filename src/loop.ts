// A tiny frame loop with resting rules: one switch (the goal). Goal on = run; goal off = keep
// running only until the host says it has settled (the fade-out), then no rAF at all. A hidden
// page stops it too, and it picks up again when the page comes back with the goal still on.

export interface LoopHooks {
  /** One frame: `dt` in ms, clamped to 0..100. */
  frame(now: number, dt: number): void;
  /** With the goal off: true once there is nothing left to draw (the loop then stops). */
  settled(): boolean;
  /** May the loop start now? (e.g. a renderer exists). Default: yes. */
  canStart?(): boolean;
  started?(): void;
  stopped?(why: string): void;
}

/** What the loop needs from the page; injectable for tests. */
export interface LoopEnv {
  request(cb: (now: number) => void): number;
  cancel(id: number): void;
  hidden(): boolean;
}

const browserEnv = (): LoopEnv => ({
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
});

export class Loop {
  goal = false;
  running = false;
  /** Smoothed frames per second while running. */
  fps = 0;
  private id = 0;
  private last = -1;
  private minFrameMs = 0;
  private readonly env: LoopEnv;

  constructor(
    private readonly hooks: LoopHooks,
    env?: Partial<LoopEnv>,
  ) {
    this.env = { ...browserEnv(), ...env };
  }

  /** The only switch: on = run, off = ease out (frames until settled), then stop. */
  setGoal(on: boolean): void {
    this.goal = on;
    if (on) this.start();
  }

  /** Cap the frame rate (0 = display rate). */
  setFrameRate(fps: number): void {
    this.minFrameMs = fps > 0 ? 1000 / fps - 2 : 0;
  }

  /** Call on visibilitychange: hidden stops, visible resumes when the goal is on. */
  visibilityChanged(): void {
    if (this.env.hidden()) this.stop("hidden");
    else if (this.goal) this.start();
  }

  /** Starts if it may (goal on or still settling, page visible, host ready). */
  start(): void {
    if (this.running || this.env.hidden()) return;
    if (this.hooks.canStart && !this.hooks.canStart()) return;
    this.running = true;
    this.last = -1;
    this.hooks.started?.();
    this.id = this.env.request(this.tick);
  }

  stop(why: string): void {
    if (!this.running) return;
    this.env.cancel(this.id);
    this.id = 0;
    this.running = false;
    this.fps = 0;
    this.hooks.stopped?.(why);
  }

  private readonly tick = (now: number): void => {
    this.id = 0;
    if (!this.running) return;
    if (this.env.hidden()) {
      this.stop("hidden");
      return;
    }
    if (this.last < 0) this.last = now - 16.7;
    const raw = now - this.last;
    if (this.minFrameMs > 0 && raw < this.minFrameMs) {
      this.id = this.env.request(this.tick);
      return;
    }
    const dt = raw < 0 ? 0 : raw > 100 ? 100 : raw;
    this.last = now;
    if (dt > 0) this.fps = this.fps === 0 ? 1000 / dt : this.fps + (1000 / dt - this.fps) * 0.05;
    this.hooks.frame(now, dt);
    if (!this.running) return; // the frame stopped it
    if (!this.goal && this.hooks.settled()) {
      this.stop("rest");
      return;
    }
    this.id = this.env.request(this.tick);
  };
}
