// Shared bits of the "dark chrome" lights (bezel). Not a
// style: a GLSL snippet they prepend to their kit2 shader body, plus the per-frame groove
// tracker that fills kit2's aux uniform. Look ("moonlight on chrome"):
//
//   colour   the cover's lead colour (the palette) tints polished silver; a grey
//            lead arrives as silver already. Red is held back: a red lead only gives a faint rose
//            sheen, never a red light. Highlights go to moonwhite; Moonglow only as a rare accent.
//   chrome   a dark room with one long horizon light seen in polished metal: dark body, one crisp
//            silver line, a faint bounce. Bodies lay a soft ink veil so they read on white covers.
//   groove   near-still while the song is quiet; kick = the shared envelope (u_pulse, untouched)
//            plus one small event; half-time snare = every 4th kick (offset 2); hats = faint 16th
//            ticks between kicks once the energy is up; the DROP (an energy jump against the
//            last ~4-12 s, at most once per 20 s, landed on the next kick) is the one big moment.
//            No strobe: every envelope is a smooth decay.
//
// aux (kit2 u_aux): x = seconds since the drop, y = beats since the last kick (0..4, from the
// measured kick period), z = seconds since the half-time snare, w = the eased kick count.

import { glslLinear, MOONWHITE_GLSL } from "./moonwhite";
import type { Kit2Ctx } from "./kit2";
import type { LightRenderState } from "./types";

/** The rare accent (moonglow #A796FF). */
export const MOONGLOW_GLSL = glslLinear("#A796FF");

export const CHROME_GLSL = `
const vec3 MW = ${MOONWHITE_GLSL};
const vec3 MOONGLOW = ${MOONGLOW_GLSL};
// polished silver at luma ~0.2, a hair cool
const vec3 SILVER = vec3(0.185, 0.198, 0.235);

// 0 = not red .. 1 = a plain red / crimson (orange and pink count less)
float redness(vec3 c) {
  float m = max(max(c.r, max(c.g, c.b)), 1e-4);
  float r = clamp((c.r - max(c.g, c.b)) / m, 0.0, 1.0);
  return smoothstep(0.3, 0.75, r) * (1.0 - smoothstep(0.35, 0.6, c.g / m));
}
// The lead colour as a tint on silver, at silver's luma; k = how much of the lead shows.
vec3 chromeTint(vec3 lead, float k) {
  float l = max(luma(lead), 1e-4);
  vec3 c = min(lead * min(0.2 / l, 6.0), vec3(1.4));
  return mix(SILVER, c, k * (1.0 - 0.8 * redness(lead)));
}
// Polished metal facing slope s (-1 = toward the screen edge .. 1 = toward the screen): a dark
// room, one crisp horizon light at h, a faint sky above it and a soft bounce below.
float envRef(float s, float h) {
  float x = (s - h) / 0.11;
  float b = (s - h - 0.75) / 0.3;
  return 0.035 + 0.1 * smoothstep(1.0, -0.6, s) + 0.18 * exp(-b * b) + exp(-x * x);
}
// a thin tapered four-point glint, arms len px, width w px
float star4(vec2 q, float len, float w) {
  float sx = exp(-q.y * q.y / (w * w)) * pow(max(1.0 - abs(q.x) / len, 0.0), 3.0);
  float sy = exp(-q.x * q.x / (w * w)) * pow(max(1.0 - abs(q.y) / len, 0.0), 3.0);
  return sx + sy;
}

// ---- groove ----
// 0 while the song is quiet (near-still intro) .. 1 once it is up
float awake() { return smoothstep(0.18, 0.55, u_energy); }
// the drop's afterglow: rises in 150 ms, ~3 s tail
float dropEnv() { float a = u_aux.x; return a > 20.0 ? 0.0 : smoothstep(0.0, 0.15, a) * exp(-a / 3.0); }
// the drop's sheen: a front racing both ways round the frame from the top centre, w px wide
float dropFront(float u, float w) {
  float a = u_aux.x;
  if (a > 2.2) return 0.0;
  float hl = RING ? u_len * 0.5 : u_res.x * 0.5;
  float q = (abs(du(u, u_res.x * 0.5)) - a / 1.5 * hl) / w;
  return exp(-q * q) * smoothstep(0.0, 0.05, a) * (1.0 - smoothstep(1.4, 2.2, a));
}
// the half-time snare: a soft hit, ~300 ms
float snareEnv() { float a = u_aux.z; return a > 4.0 ? 0.0 : smoothstep(0.0, 0.03, a) * exp(-a * 3.2); }
// which snare this is (to pick a spot for it)
float snareId() { return floor((u_beats + 2.0) / 4.0); }
// hats: faint 16th ticks between kicks (the "and" strongest), only once the song is up
float hats() {
  if (u_aux.y > 2.0) return 0.0;
  float y = fract(u_aux.y) * 4.0;
  float n = floor(y);
  float a = n < 0.5 ? 0.0 : (abs(n - 2.0) < 0.5 ? 1.0 : 0.5);
  return a * exp(-fract(y) * 7.0) * smoothstep(0.45, 0.75, u_energy);
}
// which hat tick this is (to pick a spot for it)
float hatId() { return u_beats * 4.0 + floor(fract(u_aux.y) * 4.0); }
// a faint tinted halo spilling inward from depth d0 (so every light still reads as a light)
void spill(vec3 c, float d, float d0, float S, float k) {
  if (d > d0) add(c, exp(-(d - d0) / (S * 1.1)) * k);
}
`;

interface Groove {
  kicks: number;
  kickAt: number;
  period: number;
  snareAt: number;
  dropAt: number;
  pending: number;
  hist: Float32Array;
  n: number;
  acc: number;
  accN: number;
  sampleAt: number;
}

const HIST = 64;
const SAMPLE_MS = 250;
/** One drop at most this often. */
const DROP_GAP_MS = 20000;
const grooves = new WeakMap<Kit2Ctx, Groove>();

/** A drop: the last second's mean energy is up and well above the mean 4-12 s ago. Pure, tested. */
export function dropNow(hist: Float32Array, n: number): boolean {
  if (n < 32) return false;
  let r = 0;
  for (let i = 1; i <= 4; i++) r += hist[(n - i) % HIST];
  r /= 4;
  let p = 0;
  let c = 0;
  for (let i = 16; i <= Math.min(48, n); i++, c++) p += hist[(n - i) % HIST];
  p /= c;
  return r > 0.6 && r - p > 0.17;
}

/** Fills ctx.aux for CHROME_GLSL's groove helpers. Runs every frame; allocates once per renderer. */
export function groove(st: LightRenderState, dt: number, ctx: Kit2Ctx) {
  let g = grooves.get(ctx);
  const now = st.timeMs;
  if (!g || st.kickCount < g.kicks) {
    g = { kicks: st.kickCount, kickAt: -1e12, period: 500, snareAt: -1e12, dropAt: -1e12, pending: -1, hist: g?.hist ?? new Float32Array(HIST), n: 0, acc: 0, accN: 0, sampleAt: now };
    grooves.set(ctx, g);
    ctx.aux[3] = st.kickCount;
  }
  const kicked = st.kickCount > g.kicks;
  if (kicked) {
    const iv = now - g.kickAt;
    if (iv > 250 && iv < 1200) g.period += (iv - g.period) * 0.35;
    g.kickAt = now;
    if (st.kickCount % 4 === 2) g.snareAt = now;
    g.kicks = st.kickCount;
  }
  // energy history, one sample per 250 ms while playing (cleared at rest)
  if (st.intensity < 0.05) {
    g.n = 0;
    g.acc = 0;
    g.accN = 0;
    g.pending = -1;
  } else {
    g.acc += st.energy;
    g.accN++;
    if (now - g.sampleAt >= SAMPLE_MS) {
      g.hist[g.n % HIST] = g.acc / g.accN;
      g.n++;
      g.acc = 0;
      g.accN = 0;
      g.sampleAt = now;
      if (g.pending < 0 && now - g.dropAt > DROP_GAP_MS && dropNow(g.hist, g.n)) g.pending = now;
    }
  }
  // the drop lands on the next kick (or after a second without one)
  if (g.pending >= 0 && (kicked || now - g.pending > 1000)) {
    g.dropAt = now;
    g.pending = -1;
  }
  const k = 1 - Math.exp(-Math.min(100, Math.max(0, dt)) / 140);
  if (Math.abs(st.kickCount - ctx.aux[3]) > 8) ctx.aux[3] = st.kickCount;
  ctx.aux[3] += (st.kickCount - ctx.aux[3]) * k;
  ctx.aux[0] = Math.min(99, (now - g.dropAt) / 1000);
  ctx.aux[1] = Math.min(4, (now - g.kickAt) / g.period);
  ctx.aux[2] = Math.min(99, (now - g.snareAt) / 1000);
}
