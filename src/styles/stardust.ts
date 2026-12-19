// "stardust": a band of night sky along the edge. A soft nebula glows along the seam in two album
// colours, smooth and slowly drifting, with darker lanes running through it and thinning out toward
// the screen. Over it sit stars in three tiers: many faint pin-points, fewer clear stars with a soft
// halo, and a handful of bright ones with short, thin, tapered spikes. Every star is a clean
// anti-aliased point that twinkles smoothly on its own rhythm; they crowd near the edge and thin
// out inward. Every kick makes the stars around it pop and launches a shooting star from there: a
// bright head on a long tapered tail, gliding along the frame and slightly inward before it burns
// out. HDR with bloom. Original shader, written for Nightglow.
import { kit2Style } from "../kit/kit2";
import type { LightOptions } from "../kit/types";

const FS = `
float kickPop(float u, float S) {
  float s = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 k = u_kicks[i];
    if (k.x > 1.0) continue;
    float x = du(u, k.w * u_len);
    s += k.y * exp(-x * x / (S * S * 400.0)) * exp(-k.x * 3.0);
  }
  return s;
}

// one tier of stars on a grid of cells cs px
void stars(E e, float S, float cs, float prob, float sig, float bri, float spikes, float seed, float pop) {
  vec2 c = cellsOf(e.u - u_t * S * 0.25, cs);
  float cpx = cellPx(c, cs);
  float ci = floor(c.x);
  float row = floor(e.d / cs);
  vec4 q = h4(vec2(wr(ci, c.y) + seed, row + seed * 3.0));
  float dens = prob * exp(-(row + 0.5) * cs / (S * 5.5));
  if (q.x > dens) return;
  vec2 o = vec2((fract(c.x) - (0.2 + 0.6 * q.y)) * cpx, (fract(e.d / cs) - (0.2 + 0.6 * q.z)) * cs);
  float r2 = dot(o, o);
  float tw = 0.72 + 0.28 * sin(u_t * (1.3 + 2.4 * q.w) + q.y * TAU);
  float b = bri * (0.45 + 0.55 * fract(q.w * 13.7)) * tw * (0.75 + 0.6 * u_pulse) * (1.0 + 1.6 * pop * step(0.5, fract(q.z * 7.3)));
  vec3 col = mix(HOT, sat(lift(palS(q.y * 0.6 + e.u / u_len * 0.5 + u_flow)), 1.5), 0.25 + 0.45 * fract(q.x * 31.0));
  add(col, exp(-r2 / (sig * sig)) * b);
  add(col, exp(-sqrt(r2) / (sig * 4.0)) * b * 0.06);
  if (spikes > 0.0) {
    float L = spikes * (0.75 + 0.5 * fract(q.w * 5.1));
    float ws = sig * 0.45;
    float sx = exp(-o.y * o.y / (ws * ws)) * pow(max(1.0 - abs(o.x) / L, 0.0), 3.0);
    float sy = exp(-o.x * o.x / (ws * ws)) * pow(max(1.0 - abs(o.y) / L, 0.0), 3.0);
    add(mix(col, HOT, 0.4), (sx + sy) * b * 0.55);
  }
}

void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  // the nebula: smooth, two colours, darker lanes, thinning inward
  vec2 cn = cellsOf(e.u - u_t * S * 0.25, S * 14.0);
  float n1 = gfbm(vec2(cn.x, d / (S * 6.0) - u_t * 0.02), cn.y, 3);
  vec2 cl = cellsOf(e.u - u_t * S * 0.25, S * 7.0);
  float lane = smoothstep(-0.05, 0.25, gn2(vec2(cl.x + 3.1, d / (S * 2.6) + 9.0), cl.y));
  float neb = smoothstep(-0.35, 0.45, n1) * exp(-d / (S * 2.6)) * (0.45 + 0.55 * lane);
  vec3 ca = sat(lift(palAtS(e.u)), 1.3);
  vec3 cb = sat(lift(palAtS(e.u + u_len * 0.33)), 1.3);
  vec2 cm = cellsOf(e.u - u_t * S * 0.25, S * 28.0);
  vec3 nc = mix(ca, cb, smoothstep(-0.3, 0.3, gn2(vec2(cm.x + 40.0, d / (S * 9.0)), cm.y)));
  add(nc, neb * (0.5 + 0.2 * u_energy + 0.85 * u_pulse));
  // the seam: a soft river of light along the edge
  add(mix(ca, HOT, 0.5), exp(-d / (S * 0.45)) * (0.8 + 1.5 * u_pulse));
  // a thin white-hot core on the seam, flaring on the beat
  add(HOT, exp(-d / (0.1 * S + 0.5 * u_spx)) * (0.7 + 0.6 * u_pulse));

  float pop = kickPop(e.u, S);
  float sp = 0.55 * u_spx;
  stars(e, S, S * 1.3, 0.65, S * 0.035 + sp, 1.35, 0.0, 0.0, pop);
#if !LITE
  stars(e, S, S * 1.9, 0.4, S * 0.03 + sp, 0.6, 0.0, 61.0, pop);
#endif
  stars(e, S, S * 4.2, 0.55, S * 0.06 + sp, 2.6, 0.0, 17.0, pop);
  stars(e, S, S * 9.5, 0.5, S * 0.08 + sp, 5.0, S * 1.1, 33.0, pop);

  // shooting stars from the kicks
  for (int i = 0; i < 4; i++) {
    vec4 k = u_kicks[i];
    if (k.x > 1.0) continue;
    vec3 c = sat(lift(palAtS(k.w * u_len)), 1.4);
    float dir = fract(k.z * 3.0) > 0.5 ? 1.0 : -1.0;
    float y0 = S * (0.8 + 1.6 * fract(k.z * 7.0));
    float ang = 0.1 + 0.08 * fract(k.z * 11.0);
    float tr = k.x * S * (70.0 + 20.0 * k.y);
    float x = dir * du(e.u, k.w * u_len + dir * tr);   // < 0: behind the head
    float tl = S * (16.0 + 8.0 * k.y);
    if (x > S || x < -tl) continue;
    float yy = d - (y0 + ang * (tr + x));
    float f = clamp(-x / tl, 0.0, 1.0);
    float w = S * 0.05 * (1.0 - f) + 0.5 * u_spx;
    float life = smoothstep(0.0, 0.04, k.x) * (1.0 - smoothstep(0.55, 1.0, k.x));
    float tail = exp(-yy * yy / (w * w)) * pow(1.0 - f, 2.2) * step(x, 0.0);
    float head = exp(-(x * x + yy * yy) / (S * S * 0.025));
    add(mix(c, HOT, 0.55), (tail * 2.0 + head * 3.5) * life * (0.6 + 0.5 * k.y));
    add(c, exp(-abs(yy) / (S * 0.3)) * pow(1.0 - f, 3.0) * step(x, 0.0) * 0.25 * life);
  }
}`;

const sz = (o: LightOptions) => Math.max(1, o.thicknessPx, 8 * o.pxPerCss);

export const stardust = kit2Style({
  id: "stardust",
  name: "Stardust",
  // Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-215 ms):
  // sparks pop in one frame: a touch softer attack.
  pulse: { attackMs: 22, decayScale: 1 },
  fs: FS,
  reach: (o) => sz(o) * (8.5 + 1.5 * o.glow),
  base: 0.05,
  bloom: 0.7,
  scale: 1,
});
