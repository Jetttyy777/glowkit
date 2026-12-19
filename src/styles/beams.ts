// "beams": a concert rig round the frame. Moving-head spotlights sit on the edge, each throwing a
// cone of light inward through stage haze: a bright lens at the edge, a soft-edged cone that widens
// and fades with distance, a hotter shaft down its middle, and slow rolling haze inside it so it
// reads as real light in smoke. Where two cones cross the light adds up. The heads sweep slowly in
// pairs that mirror each other; every kick snaps them to a new angle (eased, like real motors),
// flashes the lenses and pumps the cones, and every fourth kick the rig swaps to the next album
// colour. HDR with bloom. Original shader, written for Nightglow.
import { kit2Style, type Kit2Ctx } from "../kit/kit2";
import type { LightOptions, LightRenderState } from "../kit/types";

const FS = `
void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  if (d > S * 20.0) return;
  float kick = 0.0;
  // kick flare cools at 3.5/s (was 5.5): measured at a 150 ms half-decay,
  // under the 166 ms floor, and a longer shared decay trim pushed the rise step past .80 first (.79-.91),
  // so the flare itself lingers (3.5: .726 / 174 ms measured).
  for (int i = 0; i < 2; i++) kick += u_kicks[i].y * exp(-u_kicks[i].x * 3.5);
  kick = min(kick, 1.3);
  // the truss: a soft lit line along the edge the heads hang from
  vec3 cs = sat(lift(palAtS(e.u)), 1.4);
  add(cs, exp(-d / (0.3 * S)) * (0.35 + 0.3 * kick));

  // haze: big slow smooth billows, so the beams look like light in smoke
#if LITE
  float haze = 1.0;
#else
  vec2 ch = cellsOf(e.u - u_t * S * 0.8, S * 6.0);
  float haze = max(0.15, 0.6 + 1.15 * gfbm(vec2(ch.x, d / (S * 6.0) + u_t * 0.05), ch.y, 3));
#endif

  float Esp = S * 34.0;
  vec2 ce = cellsOf(e.u, Esp);
  float cp = cellPx(ce, Esp);
  float ci = floor(ce.x);
  float L = S * (12.0 + 3.0 * u_energy + 2.5 * kick);
  for (int j = -1; j <= 1; j++) {
    float id = ci + float(j);
    vec4 r = h4(vec2(wr(id, ce.y), 5.0));
    float eu = (id + 0.5) * cp;
    vec2 q = vec2(du(e.u, eu), d);
    if (abs(q.x) > S * 30.0) continue;
    float side = mod(id, 2.0) < 0.5 ? 1.0 : -1.0;
    // slow sweep + a new aim on every kick (aux.x eases toward the kick count)
    float aim = sin(u_t * (0.22 + 0.08 * r.y) + r.z * TAU) * 0.38
              + 0.42 * sin(u_aux.x * 2.17 + r.w * TAU);
    float ang = side * aim;
    vec2 dir = vec2(sin(ang), cos(ang));
    float al = dot(q, dir);
    float pp = q.x * dir.y - q.y * dir.x;
    vec3 c = sat(lift(pal(r.x * 0.35 + u_flow + floor(u_aux.y / 4.0) * 0.27)), 1.6);
    float lvl = (0.38 + 0.25 * u_energy) * (1.0 + 1.3 * kick + 0.9 * u_pulse);
    if (al > 0.0) {
      float spread = 0.16 + 0.05 * u_energy + 0.05 * kick;
      float w = S * 0.55 + al * spread;
      float x = abs(pp) / w;
      // soft-edged cone with a hotter shaft down the middle
      float cone = (1.0 - smoothstep(0.55, 1.0, x)) * 0.55 + exp(-x * x * 9.0) * 0.6;
      float fall = exp(-al / L) * smoothstep(0.0, S * 0.8, al);
      add(c, cone * fall * haze * lvl * 0.75);
      add(hotCore(c, 0.5), exp(-x * x * 30.0) * exp(-al / (L * 0.45)) * 0.35 * lvl);
      // light scattered just outside the cone, so each beam sits in a faint glow of haze
      add(c, exp(-x * x * 1.1) * fall * haze * 0.07 * lvl);
    }
    // the lens: a bright oval at the edge, flaring on the kick
    vec2 lq = vec2(pp, al) / vec2(S * 0.75, S * 0.35);
    float lens = exp(-dot(lq, lq));
    add(hotCore(c, 0.6), lens * (1.4 + 2.2 * kick));
    add(c, exp(-length(q) / (S * 1.3)) * 0.25 * (1.0 + kick));
  }
}`;

/** aux.x: the eased kick count, so the heads swing to a new angle on every kick; aux.y: kick count. */
function frame(st: LightRenderState, dt: number, ctx: Kit2Ctx) {
  const k = 1 - Math.exp(-Math.min(100, Math.max(0, dt)) / 160);
  if (Math.abs(st.kickCount - ctx.aux[1]) > 8) ctx.aux[0] = st.kickCount;
  ctx.aux[1] = st.kickCount;
  ctx.aux[0] += (st.kickCount - ctx.aux[0]) * k;
}

const sz = (o: LightOptions) => Math.max(1, o.thicknessPx, 8 * o.pxPerCss);

export const beams = kit2Style({
  id: "beams",
  name: "Beams",
  fs: FS,
  reach: (o) => sz(o) * 20,
  base: 0.04,
  bloom: 0.6,
  scale: 1,
  frame,
});
