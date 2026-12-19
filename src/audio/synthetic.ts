// A synthetic beat: a steady four-on-the-floor kick with a bar accent and slowly breathing
// loudness, as BeatFrames. No audio at all, so it runs anywhere (demos, previews, tests).

import { clamp01, type BeatFrame } from "../envelope";

export interface SyntheticBeat {
  /** Advances `dtMs` of song time and returns the frame for that moment. */
  step(dtMs: number): BeatFrame;
  /** Song time in ms. */
  readonly timeMs: number;
}

const FIRST_KICK_MS = 300;

export function syntheticBeat(bpm = 120): SyntheticBeat {
  const beatMs = 60000 / Math.min(300, Math.max(30, bpm));
  let t = 0;
  let kicks = 0;
  let nextKick = FIRST_KICK_MS;
  let lastKick = -1e9;
  return {
    get timeMs() {
      return t;
    },
    step(dtMs: number): BeatFrame {
      t += Math.max(0, dtMs);
      while (t >= nextKick) {
        kicks++;
        lastKick = nextKick;
        nextKick += beatMs;
      }
      return {
        energy: clamp01(0.55 + 0.2 * Math.sin(t / 2300) + 0.08 * Math.sin(t / 610)),
        low: clamp01(0.2 + 0.7 * Math.exp(-(t - lastKick) / 140)),
        kicks,
        kickStrength: kicks % 4 === 1 ? 1 : 0.7, // the first kick of each bar lands harder
      };
    },
  };
}
