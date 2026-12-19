// The per-frame envelopes, pure: beat frames in, energy / low / pulse / kick count / flow / drift
// out. No GL, no DOM, no timers, so tests drive it with a fake clock and a host with rAF time.

/** One analysis frame from whatever listens to the music (~60 Hz). */
export interface BeatFrame {
  /** Loudness 0..1. */
  energy: number;
  /** Low band (bass / kick drum) 0..1. */
  low: number;
  /** Running kick counter: every increase fires that many kicks (at most 2 per frame). */
  kicks: number;
  /** Strength of the newest kick 0..1. */
  kickStrength: number;
}

/** No frame for this long: drift gently on a quiet baseline instead of freezing. */
export const STALE_MS = 600;
export const IDLE_ENERGY = 0.28;
/** Kick pulse envelope. The largest frame step carries ~75% of a rise (a short lag, not a slow
 *  swell), and the rendered half-decay is ~165-215 ms. The decay has a shoulder: a hit fades as
 *  exp(-age / LIN - (age / SHOULDER)^2) (age = ms since the hit), long enough to read, yet clean
 *  (~3%) before the next beat at 120 bpm, which a plain exponential that slow can't do. The pulse
 *  eases up toward the hit with ATTACK. Shared by every light style; a style whose shading bends
 *  the pulse (tone curve, products of pulse terms) trims it with its own `pulse` tune. */
export const PULSE_ATTACK_MS = 20;
export const PULSE_DECAY_LIN_MS = 450;
export const PULSE_DECAY_SHOULDER_MS = 330;
/** Highest pulse a run of kicks can stack up to. */
export const PULSE_MAX = 1.25;
/** The afterglow: the same punch, a softer fade. Stretches both decay times above (never the
 *  attack) by tau 95 -> 115 ms,
 *  so every style's tail is ~21% longer than the reference fit (the envelope's half-decay from the
 *  hit ~183 -> ~233 ms; ~8% instead of ~3% left at the next 120 bpm beat).
 *  1 = the reference fit. */
export const AFTERGLOW = 115 / 95;
/** The afterglow is tempo-scaled so fast songs don't smear: measured at 174 bpm, the full
 *  afterglow left ~0.48 of a hit still lit at the next beat (reference fit ~0.35) and the beat swing
 *  fell ~18% (up to -35% on the busiest styles). Full afterglow at or below AFTERGLOW_FULL_BPM, the reference fit (1) at or
 *  above AFTERGLOW_OFF_BPM, linear in the beat period between. AFTERGLOW_OFF_BPM = Infinity turns
 *  the scaling off. The tempo has to be slow and stable: a fast running mean let a trap song's kick
 *  rolls and double kicks push it past 180 bpm and back, so the afterglow switched off and on
 *  between sections (a visible "breathing"). Now it's beatEstimate() over the last TEMPO_WINDOW_MS
 *  of gaps, and once locked the afterglow moves at most AFTERGLOW_SLEW_PER_S. */
export const AFTERGLOW_FULL_BPM = 140;
export const AFTERGLOW_OFF_BPM = 180;
/** Hit gaps outside this range (ms) are fills/flams or breaks, not the beat: ignored. A flam (a hit
 *  sooner than MIN after the last) is the same hit, so it doesn't restart the gap either. */
const BEAT_GAP_MIN_MS = 150;
const BEAT_GAP_MAX_MS = 1500;
/** The tempo looks at this much of the past (ms). */
export const TEMPO_WINDOW_MS = 10000;
/** Gaps this close to the median (fraction) are averaged; the rest are fills. */
const TEMPO_BAND = 0.15;
/** Song start: until this much beat (ms of gaps, and TEMPO_LOCK_GAPS gaps) is in, the afterglow
 *  follows the tempo at once, as before; locked, it slews. */
const TEMPO_LOCK_MS = 2000;
const TEMPO_LOCK_GAPS = 4;
/** Locked: the afterglow moves at most this much of its full range a second. */
export const AFTERGLOW_SLEW_PER_S = 0.1;

/** How much of the afterglow a beat period (ms) gets: 1 = full, 0 = the reference fit
 *  (null = no tempo yet: full). */
export function afterglowFrac(beatMs: number | null): number {
  if (beatMs === null || !Number.isFinite(AFTERGLOW_OFF_BPM)) return 1;
  const full = 60000 / AFTERGLOW_FULL_BPM;
  const off = 60000 / AFTERGLOW_OFF_BPM;
  return beatMs >= full ? 1 : beatMs <= off ? 0 : (beatMs - off) / (full - off);
}
const stretch = (f: number) => (f >= 1 ? AFTERGLOW : 1 + (AFTERGLOW - 1) * f);
/** The afterglow stretch for a beat period (ms, null = no tempo yet: full afterglow). */
export function afterglowAt(beatMs: number | null): number {
  return stretch(afterglowFrac(beatMs));
}

/** The beat period (ms) from recent hit gaps: the time-weighted median (the gap the music sat on
 *  for most of the window, so a burst of short gaps counts by its length, not its hit count), then
 *  the mean of the gaps within TEMPO_BAND of it (a steady beat's frame jitter averages out). */
export function beatEstimate(gaps: readonly number[]): number | null {
  if (!gaps.length) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  let total = 0;
  for (const g of sorted) total += g;
  let med = sorted[0];
  for (let i = 0, acc = 0; i < sorted.length; i++) {
    med = sorted[i];
    if ((acc += med) >= total / 2) break;
  }
  let sum = 0;
  let n = 0;
  for (const g of sorted) if (Math.abs(g - med) <= TEMPO_BAND * med) (sum += g), n++;
  return sum / n;
}

/** Per-style trim of the shared envelope: attack time and a stretch on both decay times. A style
 *  whose look runs through a tone curve (kit2) only sees the curve's shoulder near full brightness:
 *  turned down, the same pulse renders softer (slower to look risen, quicker to look gone), so the
 *  envelope moves toward `dimAttack` x attack and `dimDecay` x decay as the brightness goes to 0. */
export interface PulseTune {
  attackMs: number;
  decayScale: number;
  /** Attack multiplier at brightness 0 (1 = none). */
  dimAttack?: number;
  /** Decay multiplier at brightness 0 (1 = none). */
  dimDecay?: number;
  /** Attack multiplier in lite (30 fps), default LITE_ATTACK. */
  liteAttack?: number;
  /** Decay multiplier in lite (default 1): a style whose lite drops extras can read shorter there. */
  liteDecay?: number;
}
export const DEFAULT_PULSE: PulseTune = { attackMs: PULSE_ATTACK_MS, decayScale: 1 };

/** How far into the tone curve's shoulder a brightness sits: 1 at full, 0 at none. The kit2 peak
 *  runs ~0.83 x its gain (0.2 + 1.6 b^1.15); the curve 1 - e^-x squeezes a peak by (1 - e^-x) / x,
 *  so the weight is that squeeze, scaled between brightness 0 and 1. */
const squeeze = (b: number) => {
  const x = 0.83 * (0.2 + 1.6 * Math.pow(b, 1.15));
  return (1 - Math.exp(-x)) / x;
};
const SQ0 = squeeze(0);
const SQ1 = squeeze(1);
export function shoulderWeight(brightness: number): number {
  const b = brightness < 0 ? 0 : brightness > 1 ? 1 : brightness;
  return (SQ0 - squeeze(b)) / (SQ0 - SQ1);
}

/** Lite runs at 30 fps: a rise that lands inside one frame reads as a jump, so the attack runs
 *  twice as long there. */
export const LITE_ATTACK = 2;

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const approach = (cur: number, goal: number, dt: number, tau: number) =>
  cur + (goal - cur) * (1 - Math.exp(-dt / tau));

/** The kick envelope's state: `target` = the hit (decays from `age` ms since it landed),
 *  `pulse` = what the styles see (eases up toward the target, falls with it). */
export class PulseEnvelope {
  pulse = 0;
  target = 0;
  age = 0;
  tune: PulseTune = DEFAULT_PULSE;
  /** The light's brightness 0..1: bends the tune by its dim factors. */
  brightness = 1;
  /** Lite (30 fps): the attack runs LITE_ATTACK (or the tune's liteAttack) x longer. */
  lite = false;
  /** The beat period (ms, beatEstimate over the window), null until two hits land close enough. */
  beatMs: number | null = null;
  /** The afterglow in use, 0 (reference fit) .. 1 (full): follows afterglowFrac(beatMs). */
  glow = 1;
  private sinceHit = Infinity;
  private clock = 0;
  private locked = false;
  private gaps: number[] = [];
  private gapAt: number[] = [];

  /** A hit raising the target restarts its decay. Every hit feeds the tempo. */
  hit(target: number) {
    const gap = this.sinceHit;
    if (gap >= BEAT_GAP_MIN_MS) {
      this.sinceHit = 0;
      if (gap <= BEAT_GAP_MAX_MS) this.tempo(gap);
    }
    if (target < this.target) return;
    this.target = target;
    this.age = 0;
  }

  step(dt: number) {
    const t = this.tune;
    const w = t.dimAttack === undefined && t.dimDecay === undefined ? 1 : shoulderWeight(this.brightness);
    const fa = (t.dimAttack ?? 1) + (1 - (t.dimAttack ?? 1)) * w;
    const fd = (t.dimDecay ?? 1) + (1 - (t.dimDecay ?? 1)) * w;
    this.sinceHit += dt;
    this.clock += dt;
    const want = afterglowFrac(this.beatMs);
    if (!this.locked) this.glow = want;
    else {
      const m = (AFTERGLOW_SLEW_PER_S * dt) / 1000;
      this.glow += want - this.glow > m ? m : want - this.glow < -m ? -m : want - this.glow;
    }
    const k = Math.max(0.1, stretch(this.glow) * t.decayScale * fd * (this.lite ? t.liteDecay ?? 1 : 1));
    const lin = PULSE_DECAY_LIN_MS * k;
    const sh = PULSE_DECAY_SHOULDER_MS * k;
    const a = this.age + dt;
    this.target *= Math.exp(-dt / lin - (a * a - this.age * this.age) / (sh * sh));
    this.age = Math.min(a, 60000);
    if (this.target < 1e-5) this.target = 0;
    const attack = Math.max(1, t.attackMs * fa * (this.lite ? t.liteAttack ?? LITE_ATTACK : 1));
    this.pulse = this.target > this.pulse ? approach(this.pulse, this.target, dt, attack) : this.target;
  }

  /** A beat gap (ms) lands: the window drops what's older than TEMPO_WINDOW_MS and re-estimates. */
  private tempo(gap: number) {
    this.gaps.push(gap);
    this.gapAt.push(this.clock);
    let old = 0;
    while (old < this.gapAt.length && this.gapAt[old] < this.clock - TEMPO_WINDOW_MS) old++;
    if (old) (this.gaps.splice(0, old), this.gapAt.splice(0, old));
    this.beatMs = beatEstimate(this.gaps);
    if (!this.locked && this.gaps.length >= TEMPO_LOCK_GAPS) {
      let span = 0;
      for (const g of this.gaps) span += g;
      if (span >= TEMPO_LOCK_MS) (this.locked = true), (this.glow = afterglowFrac(this.beatMs));
    }
  }

  reset() {
    this.pulse = this.target = 0;
    this.beatMs = null;
    this.glow = 1;
    this.sinceHit = Infinity;
    this.clock = 0;
    this.locked = false;
    this.gaps = [];
    this.gapAt = [];
  }
}

/** Shimmer noise periods are 7 and 19, so wrapping at a multiple of 133 is seamless. */
const DRIFT_WRAP = 133 * 30;

/** Everything a light reads that moves with the music. Three ways in, all through here:
 *  `consume` (analyser frames with a running kick counter), `fire` (a kick you already know) and
 *  `level` (loudness only). `override` pins the pulse for hosts that drive it themselves. */
export class Envelope {
  lastFrameAt = -Infinity;
  lastKicks: number | null = null;
  targetEnergy = IDLE_ENERGY;
  targetLow = 0;
  energy = IDLE_ENERGY;
  low = 0;
  readonly env = new PulseEnvelope();
  kickCount = 0;
  flow: number;
  drift: number;
  /** No frame for STALE_MS at the last step. */
  stale = true;
  /** Set: the pulse styles see (and flow / drift react to) is this value, not the kick envelope. */
  override: number | null = null;

  /** Random phases by default so several lights don't move in lockstep. */
  constructor(flow = Math.random(), drift = Math.random() * 50) {
    this.flow = flow;
    this.drift = drift;
  }

  /** What the styles see (0..~1.25). */
  get pulse(): number {
    return this.override ?? this.env.pulse;
  }
  /** The hit the pulse eases toward. */
  get pulseTarget(): number {
    return this.env.target;
  }
  /** The active style's trim of the envelope (DEFAULT_PULSE when it has none). */
  setTune(t: Partial<PulseTune> | undefined) {
    this.env.tune = { ...DEFAULT_PULSE, ...t };
  }
  /** The light's brightness (0..1) and lite mode, for the envelope's trim. */
  setLook(brightness: number, lite: boolean) {
    this.env.brightness = brightness;
    this.env.lite = lite;
  }

  /** `n` kicks at `strength` (0..1) land now. */
  fire(strength: number, n = 1) {
    const amp = 0.4 + 0.6 * clamp01(strength);
    let t = this.env.target;
    for (let i = 0; i < n; i++) t = Math.min(PULSE_MAX, Math.max(amp, t + amp * 0.35));
    this.env.hit(t);
    this.kickCount += n;
  }

  /** Loudness without kicks (a host that detects beats some other way). */
  level(energy: number, low: number, now: number) {
    this.lastFrameAt = now;
    this.targetEnergy = clamp01(energy);
    this.targetLow = clamp01(low);
  }

  /** One analyser frame at time `now` (ms). */
  consume(f: BeatFrame, now: number) {
    this.level(f.energy, f.low, now);
    if (this.lastKicks === null || f.kicks < this.lastKicks) {
      this.lastKicks = f.kicks; // first frame after a start, or the detector was recreated
    } else if (f.kicks > this.lastKicks) {
      this.fire(f.kickStrength, Math.min(f.kicks - this.lastKicks, 2));
      this.lastKicks = f.kicks;
    }
  }

  /** The loop (re)starts: the next frame's kick counter is the new baseline. */
  restart() {
    this.lastKicks = null;
  }

  /** The loop stopped: no pulse carried into the next start. */
  rest() {
    this.env.reset();
  }

  /** Advances everything by `dt` ms at time `now`. `speed` = the Speed setting 0..1; returns it
   *  clamped (the effective speed the styles get). */
  step(now: number, dt: number, speed: number): number {
    const sp = clamp01(speed);
    const stale = now - this.lastFrameAt > STALE_MS;
    this.stale = stale;
    const tE = stale ? IDLE_ENERGY : this.targetEnergy;
    const tL = stale ? 0 : this.targetLow;
    this.energy = approach(this.energy, tE, dt, tE > this.energy ? 180 : 900);
    this.low = approach(this.low, tL, dt, 70);

    this.env.step(dt); // ~600 ms to near zero
    const pulse = this.pulse;

    this.flow += (dt / 1000) * (0.004 + 0.045 * sp) * (0.7 + 0.6 * this.energy) * (1 + 5 * pulse);
    if (this.flow > 1000) this.flow -= 1000;
    this.drift += (dt / 1000) * (0.05 + 0.75 * sp) * (1 + 1.5 * pulse);
    if (this.drift > DRIFT_WRAP) this.drift -= DRIFT_WRAP;
    return sp;
  }
}
