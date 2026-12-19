// "scope": a heart monitor running round the frame. Three bright write-heads sweep along the edge,
// each drawing a crisp phosphor trace behind it on a faint dotted graticule. The trace glows hot
// where it was just drawn and fades as it ages, and is wiped clean just before the next head comes
// round, like a real monitor. Every kick is a heartbeat: the heads draw a full beat into the trace
// (a small bump, a sharp spike up and down, a slow wave after), so the beats stay on screen as
// spikes that scroll out of view and fade. A held note leaves a calm line with a faint tremor.
// HDR with bloom and a short phosphor trail. Original shader, written for Nightglow.
import { kit2Style, type Kit2Ctx } from "../kit/kit2";
import type { LightOptions, LightRenderState } from "../kit/types";

const FS = `
// one heartbeat, z = how far past its start in thicknesses
float beat(float z) {
  if (z < -0.5 || z > 8.0) return 0.0;
  float g1 = (z - 1.0) / 0.45;
  float g2 = (z - 2.55) / 0.17;
  float g3 = (z - 2.95) / 0.2;
  float g4 = (z - 3.35) / 0.2;
  float g5 = (z - 5.4) / 0.65;
  return 0.12 * exp(-g1 * g1) - 0.14 * exp(-g2 * g2) + exp(-g3 * g3) - 0.32 * exp(-g4 * g4) + 0.24 * exp(-g5 * g5);
}
float sigAt(float dist, float vr, float S) {
  float s = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 k = u_kicks[i];
    if (k.x > 30.0) continue;
    s += beat((k.x * vr - dist) / S) * (0.75 + 0.35 * k.y);
  }
  return s;
}

void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  const float H = 3.0;
  float v = S * 42.0;                 // px per clock second
  float vr = v * u_aux.x;             // px per real second (kick ages are real seconds)
  float gap = u_len / H;
  float base = u_t * v;
  float dist = mod(base - e.u, gap);  // how far behind the nearest head this point is
  float yb = S * 2.2;
  float A = S * 2.6;
  float tt = u_t - dist / v;
  float s0 = sigAt(dist, vr, S);
  float s1 = sigAt(dist + 1.0, vr, S);
  float tremor = gn1(tt * 9.0, 0.0) * S * 0.07 + gn1(tt * 31.0 + 5.0, 0.0) * S * 0.03;
  float y = yb + A * s0 + tremor;
  float slope = A * (s0 - s1);
  float r = abs(d - y) * inversesqrt(1.0 + slope * slope);
  float age = dist / v;
  float phos = exp(-age / 2.2) * smoothstep(0.0, S * 2.0, gap - dist);
  vec3 c = sat(lift(palAt(e.u)), 1.7);
  float w = S * (0.08 + 0.05 * exp(-age * 3.0)) + 0.5 * u_spx;
  float core = exp(-r * r / (w * w));
  float lvl = (0.8 + 0.3 * u_energy);
  add(mix(c, HOT, 0.6 * exp(-age * 2.0)), core * phos * 2.8 * lvl);
  add(c, exp(-r / (S * 0.5)) * phos * 0.55 * lvl);
  add(c, exp(-r / (S * 1.6)) * phos * 0.1 * lvl);

  // the write-heads
  for (int h = 0; h < 3; h++) {
    float hx = du(e.u, base - float(h) * gap);
    if (abs(hx) > S * 3.0) continue;
    float hy = d - (yb + A * sigAt(0.0, vr, S) + gn1(u_t * 9.0, 0.0) * S * 0.07);
    float q = (hx * hx + hy * hy) / (S * S * 0.06 + u_spx * u_spx);
    add(HOT, exp(-q) * 3.5 * (1.0 + u_pulse));
    add(c, exp(-q * 0.1) * 0.6 * (1.0 + u_pulse));
  }

  // the graticule: faint dots, brighter every fifth
  vec2 cg = cellsOf(e.u, S * 1.1);
  float gx = (fract(cg.x) - 0.5) * cellPx(cg, S * 1.1);
  float major = mod(floor(cg.x), 5.0) < 0.5 ? 1.0 : 0.0;
  float gl = 0.0;
  for (int i = 0; i < 3; i++) {
    float gy = d - S * (0.5 + 1.7 * float(i) + 0.0);
    gl += exp(-(gx * gx + gy * gy) / (S * S * 0.004 + u_spx * u_spx * 0.6));
  }
  add(mix(c, HOT, 0.3), gl * (0.22 + 0.25 * major) * lvl);
  add(c, exp(-d / (S * 0.12 + 0.5 * u_spx)) * 0.5 * lvl);
}`;

/** aux.x = the clock rate (clock seconds per real second), so the beats land where the heads are. */
function frame(st: LightRenderState, _dt: number, ctx: Kit2Ctx) {
  ctx.aux[0] = 0.35 + 1.3 * st.opts.speed;
}

const sz = (o: LightOptions) => Math.max(1, o.thicknessPx, 8 * o.pxPerCss);

export const scope = kit2Style({
  id: "scope",
  name: "Scope",
  // Kick envelope trim, round 12: the beat is drawn into the trace by the moving heads, so the rim read
  // .645 of a rise in its largest frame step at the shared 20 ms attack; a quicker attack lifts it.
  pulse: { attackMs: 14.5 },
  fs: FS,
  reach: (o) => sz(o) * (8 + 1.5 * o.glow),
  base: 0.04,
  trails: 60,
  bloom: 0.9,
  scale: 1,
  frame,
});
