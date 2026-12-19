// "snow": a frosted edge on a winter night. A crisp line of frost sits on the edge, grown over
// with a soft rime of ice crystals that glitter as they catch the light, and an icy glow breathes
// just inside it, all in a pale tint of the album colour. Soft round flakes drift slowly down
// through the lit band in three depths (far ones small and sharp, near ones large and blurred
// like out-of-focus bokeh). Each kick is a gust: the flakes are pushed sideways (near ones most)
// and settle, and the frost flares. HDR with bloom. Original shader, written for Nightglow.
//
// The flakes live in screen space (not edge space), so they fall the same way on every side.
// One flake per cell, kept inside it, so each layer looks at a single cell.
import { kit2Style, type Kit2Ctx } from "../kit/kit2";
import type { LightOptions, LightRenderState } from "../kit/types";

const FS = `
void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  vec3 tint = sat(lift(mix(palAt(e.u), HOT, 0.35)), 1.3);
  // the frost line
  float yr = d / (S * 0.1 + 0.6 * u_spx);
  add(mix(tint, HOT, 0.35), exp(-yr * yr) * (1.43 + 0.4 * u_energy + 0.9 * u_pulse));
  // the rime: an uneven crust of ice crystals hugging the edge
  vec2 cr = cellsOf(e.u, S * 1.1);
  float rime = fbm(vec2(cr.x, d / (S * 0.9)), cr.y, 3);
  float crust = S * (0.5 + 0.9 * vn2(vec2(cellsOf(e.u, S * 9.0).x, 3.0), cellsOf(e.u, S * 9.0).y));
  float rm = smoothstep(0.42, 0.75, rime) * (1.0 - smoothstep(crust * 0.6, crust, d));
  add(mix(tint, HOT, 0.2), rm * (0.72 + 0.25 * u_energy + 0.45 * u_pulse));
  // the icy glow breathing inside it
  add(tint, exp(-d / (S * (1.0 + 0.8 * u_glow))) * (0.29 + 0.12 * u_energy + 0.26 * u_pulse));
  // ice glints: tiny four-ray stars that catch the light in turn
  vec2 cg = cellsOf(e.u, S * 1.6);
  float gi = floor(cg.x);
  vec4 gr = h4(vec2(wr(gi, cg.y), 2.0));
  float gx = du(e.u, (gi + 0.25 + 0.5 * gr.w) * cellPx(cg, S * 1.6));
  float gy = d - S * (0.15 + 0.6 * gr.z * gr.z);
  float tw = smoothstep(0.6, 1.0, sin(u_t * (1.2 + 2.0 * gr.x) + gr.y * TAU)) * step(gr.z, 0.7);
  float gw = S * 0.035 + 0.4 * u_spx;
  float star = exp(-(gx * gx + gy * gy) / (S * S * 0.01))
    + 0.6 * (exp(-abs(gx) / (S * 0.45)) * exp(-gy * gy / (gw * gw)) + exp(-abs(gy) / (S * 0.45)) * exp(-gx * gx / (gw * gw)));
  add(HOT, star * tw * (2.4 + 1.2 * u_pulse));

  float band = exp(-d / (S * 3.6)) * (1.0 - smoothstep(6.5 * S, 9.0 * S, d));
  if (band < 0.01) return;
#if LITE
  const int LAYERS = 2;
#else
  const int LAYERS = 3;
#endif
  for (int l = 0; l < LAYERS; l++) {
    float fl = float(l);                       // 0 far, 1 mid, 2 near
    float C = S * (2.6 + 2.2 * fl);
    float fall = S * (1.0 + 0.9 * fl);
    vec2 p = v_px;
    p.y -= u_t * fall + fl * 517.0;
    p.x -= u_aux.x * S * (1.2 + 1.6 * fl) + fl * 311.0;
    vec2 cell = floor(p / C);
    vec4 r = h4(cell + vec2(fl * 41.0, 7.0));
    if (r.x > 0.62 - 0.12 * fl) continue;
    vec2 ctr = (cell + 0.3 + 0.4 * r.yz) * C;
    ctr.x += sin(u_t * (0.4 + 0.3 * r.w) + r.y * TAU) * C * 0.1;
    float rad = S * (0.1 + 0.16 * fl + 0.08 * r.w) + 0.4 * u_spx;
    float soft = 1.0 + 1.4 * fl;               // near flakes blur (bokeh)
    float q = length(p - ctr) / rad;
    float g = exp(-q * q / soft);
    float disc = clamp((1.0 - q) * rad / (u_spx * soft) + 0.5, 0.0, 1.0);
    float lvl = (1.3 + 0.5 * fl) / soft * (1.1 + 0.4 * u_energy + 0.3 * u_pulse);
    vec3 col = mix(tint, HOT, 0.6 - 0.2 * fl);
    add(col, band * (0.7 * g + 0.45 * disc) * lvl);
  }
}`;

/** aux.x = sideways gust offset (thicknesses): each kick pushes, then it eases. */
function frame(st: LightRenderState, dt: number, ctx: Kit2Ctx) {
  const s = Math.min(100, Math.max(0, dt)) / 1000;
  const speedK = 0.35 + 1.3 * st.opts.speed;
  ctx.aux[1] = ctx.aux[1] * Math.exp(-s * 2.2) + st.pulse * s * 9 * speedK;
  ctx.aux[0] = (ctx.aux[0] + ctx.aux[1] * s + 0.15 * speedK * s) % 10000;
}

const sz = (o: LightOptions) => Math.max(1, o.thicknessPx, 8 * o.pxPerCss);

export const snow = kit2Style({
  id: "snow",
  name: "Snow",
  // Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-215 ms):
  // flakes brighten on the kick: a touch quicker attack and longer decay.
  pulse: { attackMs: 18, decayScale: 1.1 },
  fs: FS,
  reach: (o) => sz(o) * 9.5,
  base: 0.2,
  bloom: 0.85,
  exposure: 0.72,
  scale: 1,
  frame,
});
