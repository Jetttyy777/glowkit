// "embers": the edge smoulders like the rim of a coal bed. A glowing seam runs round the frame
// with long hot patches that slowly wander and breathe, a fine flicker inside them, deep album
// colour in the cool parts and white-hot where it burns hardest. Live embers keep lifting off the
// hot patches, drifting inward on the heat, swaying and winking out. The music is breath on the
// coals: louder parts and every kick make the whole seam glow up, then settle. Each kick also
// blows on ONE spot: it flares and spits a burst of sparks that shoot in, drag, curl and wink
// out. HDR with bloom and short spark trails. Original shader, written for Nightglow.
import { kit2Style, type Kit2Ctx } from "../kit/kit2";
import type { LightOptions, LightRenderState } from "../kit/types";

const FS = `
void shade(E e) {
  float S = max(u_th, 6.0 * u_px);
  float d = e.d;
  float breath = u_aux.x;
  // the coal bed: slow hot patches along the seam, a fine flicker inside them
  vec2 cb = cellsOf(e.u, S * 16.0);
  float coal = 0.12 + 0.88 * smoothstep(0.35, 0.85, vn2(vec2(cb.x, u_t * 0.16), cb.y));
  vec2 cf = cellsOf(e.u, S * 2.2);
  float fk = vn2(vec2(cf.x, u_t * 1.9), cf.y);
  // each kick blows on one spot: it flares
  float flare = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 k = u_kicks[i];
    if (k.x > 1.6) continue;
    float x = du(e.u, k.w * u_len) / (S * (7.0 + 5.0 * k.y));
    flare += (0.7 + 0.8 * k.y) * exp(-k.x * 2.4) * exp(-x * x);
  }
  float heat = coal * (0.55 + 0.35 * u_energy + 0.6 * breath) * (0.75 + 0.5 * fk) + flare;
  vec3 c = sat(lift(palAt(e.u)), 1.55);
  vec3 col = mix(c * 0.55, c, smoothstep(0.1, 0.6, heat));
  col = mix(col, HOT, smoothstep(0.75, 1.7, heat) * 0.6);
  // the seam: a hot glowing crust, thicker where it burns
  float sw = S * (0.25 + 0.3 * min(heat, 1.5));
  add(col, heat * 2.4 * exp(-d / sw));
  add(c, heat * (0.3 + 0.25 * u_glow) * exp(-d / (S * (1.2 + 1.6 * u_glow))));
  // glowing grains in the coal: fine hot specks that shimmer inside the hot patches
  vec2 cg = cellsOf(e.u, S * 0.55);
  float grain = pow(vn2(vec2(cg.x, d / (S * 0.55) + u_t * 0.6), cg.y), 5.0);
  add(mix(c, HOT, 0.5), grain * heat * 5.0 * exp(-d / (S * 0.7)));

#if LITE
  const int J = 0;
  const int SP = 3;
  const int EL = 1;
#else
  const int J = 1;
  const int SP = 6;
  const int EL = 2;
#endif
  // live embers lifting off the hot patches on the heat
  for (int l = 0; l < EL; l++) {
  float fl = float(l);
  float ec = S * (2.4 + 1.7 * fl);
  vec2 ce = cellsOf(e.u + fl * S * 7.3, ec);
  float cs = cellPx(ce, ec);
  float ci = floor(ce.x);
  for (int j = -J; j <= J; j++) {
    float id = ci + float(j);
    vec4 r = h4(vec2(wr(id, ce.y), 23.0 + fl * 19.0));
    float P = 2.2 + 2.4 * r.w;
    float cyc = u_t / P + r.y;
    float ph = fract(cyc);
    vec4 rb = h4(vec2(wr(id, ce.y) + fl * 777.0, floor(cyc)));
    float cx = (id + 0.5) * cs - fl * S * 7.3;
    vec2 hb = cellsOf(cx, S * 16.0);
    float here = 0.22 + 0.78 * smoothstep(0.3, 0.9, vn2(vec2(hb.x, u_t * 0.16), hb.y));
    if (rb.x > 0.45 + 0.5 * here + 0.2 * u_energy) continue;
    float ex = du(e.u, cx + (rb.y - 0.5) * cs * 0.8 + sin(ph * 5.0 + rb.z * TAU) * S * (0.4 + 0.9 * ph));
    float ey = d - S * (0.3 + ph * (4.5 + 6.0 * rb.z));
    float rad = S * (0.09 + 0.07 * rb.w) + 0.5 * u_spx;
    float life = pow(1.0 - ph, 1.6) * smoothstep(0.0, 0.08, ph);
    float wink = 0.55 + 0.45 * sin(u_t * (9.0 + 8.0 * rb.w) + rb.z * 40.0);
    vec3 ecol = mix(c, HOT, 0.5 * (1.0 - ph));
    float g = exp(-(ex * ex + ey * ey) / (rad * rad));
    add(ecol, g * life * wink * 4.2);
    add(c, exp(-(ex * ex + ey * ey) / (rad * rad * 12.0)) * life * 0.4);
  }
  }

  // ...and each kick spits a burst of sparks
  for (int i = 0; i < 8; i++) {
    vec4 k = u_kicks[i];
    float age = k.x;
    if (age > 1.5) continue;
    float x0 = du(e.u, k.w * u_len);
    if (abs(x0) > S * 24.0 || d > S * 16.0) continue;
    float n = 3.0 + floor(min(k.y, 1.2) * 3.0);
    vec3 kc = sat(lift(pal(k.z * 0.5 + u_flow)), 1.5);
    for (int j = 0; j < SP; j++) {
      float fj = float(j);
      if (fj >= n) break;
      vec4 r = h4(vec2(k.z * 65536.0 + fj, 9.0));
      float life = 0.7 + 0.7 * r.x;
      if (age > life) continue;
      float a = (r.y - 0.5) * 1.4;
      vec2 dir = vec2(sin(a), cos(a));
      float v0 = S * (11.0 + 13.0 * r.z) * (0.8 + 0.4 * k.y);
      vec2 pc = vec2(0.0, S * 0.3) + dir * v0 * (1.0 - exp(-age * 2.2)) / 2.2
        + vec2(sin(age * 4.0 + r.w * TAU) * S * 0.5 * age, 0.0);
      vec2 vel = dir * v0 * exp(-age * 2.2);
      float tl = max(length(vel) * 0.07, S * 0.12);
      vec2 q = vec2(x0, d) - pc;
      float al = clamp(dot(q, dir), -tl, 0.0);
      vec2 off = q - dir * al;
      float w = S * 0.08 + 0.6 * u_spx;
      float o2 = dot(off, off);
      float fade = 1.0 - smoothstep(life * 0.45, life, age);
      float wink = age > life * 0.5 ? 0.4 + 0.6 * step(0.3, h1(fj + floor(age * 22.0) * 13.0 + k.z * 999.0)) : 1.0;
      add(mix(kc, HOT, 0.55), exp(-o2 / (w * w)) * (1.0 + 0.7 * al / tl) * fade * wink * 3.2);
      add(kc, exp(-o2 / (w * w * 9.0)) * fade * 0.35);
    }
  }
}`;

/** Breath: follows the kick pulse up fast, settles over ~half a second. Kept in aux.x. It carries
 *  most of the glow, so its rise sets the visible attack: at 50 ms it took 3-4 frames (largest
 *  frame step 0.58-0.61 of the rise against the ~0.75 we aim for); 20 ms up, 500 ms down. */
const BREATH_UP_MS = 20;
const BREATH_DOWN_MS = 500;
function frame(st: LightRenderState, dt: number, ctx: Kit2Ctx) {
  const ms = Math.min(100, Math.max(0, dt));
  const cur = ctx.aux[0];
  const k = st.pulse > cur ? 1 - Math.exp(-ms / BREATH_UP_MS) : 1 - Math.exp(-ms / BREATH_DOWN_MS);
  ctx.aux[0] = cur + (st.pulse - cur) * k;
}

const S = (o: LightOptions) => Math.max(1, o.thicknessPx, 6 * o.pxPerCss);

export const ember = kit2Style({
  id: "ember",
  name: "Embers",
  // Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-215 ms):
  // the rim follows the pulse-driven glow, not the slow breath, so the breath does not hold the decay up.
  pulse: { attackMs: 12, decayScale: 0.9 },
  fs: FS,
  reach: (o) => S(o) * 15,
  base: 0.2,
  trails: 40,
  bloom: 0.9,
  exposure: 0.7,
  scale: 1,
  frame,
});
