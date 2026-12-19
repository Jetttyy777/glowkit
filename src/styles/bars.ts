// "bars": a sleek spectrum analyser round the frame. Rounded glassy bars with clean gaps rise
// from the edge, each lit in an album colour that brightens to a hot tip, with a glass highlight
// down one side and a thin bright cap line. Above every bar a small peak marker hangs where the
// bar last reached and then falls back under gravity, the way a good hi-fi meter does. The bars
// dance to the music's energy, rise in a broad swell around every kick, and the whole meter
// flashes on the beat. HDR with bloom. Original shader, written for Nightglow.
import { kit2Style } from "../kit/kit2";
import type { LightOptions } from "../kit/types";

const FS = `
float barH(float id, float n, float t, float cu, float S) {
  float a = vn1(id * 0.43 + t * 2.4, 0.0);
  float b = vn1(id * 0.13 - t * 1.1 + 40.0, 0.0);
  float c = vn1(id * 1.7 + t * 5.0 + 90.0, 0.0);
  float v = a * 0.5 + b * 0.35 + c * 0.25;
  v = pow(clamp(v - 0.12, 0.0, 1.0), 1.5);
  float h = S * (0.35 + 6.0 * v * (0.35 + 0.85 * u_energy));
  for (int k = 0; k < 4; k++) {
    vec4 q = u_kicks[k];
    float age = q.x - (u_mt - t) * 0.6;
    if (age < 0.0 || age > 1.2) continue;
    float x = du(cu, q.w * u_len) / (S * 22.0);
    h += S * 3.2 * q.y * exp(-age * 4.0) * smoothstep(0.0, 0.04, age) * exp(-x * x);
  }
  return h;
}

void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  float P = S * 1.45;
  vec2 cb = cellsOf(e.u, P);
  float cp = cellPx(cb, P);
  float id = floor(cb.x);
  float cu = (id + 0.5) * cp;
  float x = du(e.u, cu);
  float bw = cp * 0.66;
  float h = barH(wr(id, cb.y), cb.y, u_mt, cu, S);
  // peak hold: the highest the bar reached lately, falling back under gravity
  float pk = h;
  for (int i = 1; i < 6; i++) {
    float tau = float(i) * 0.12;
    pk = max(pk, barH(wr(id, cb.y), cb.y, u_mt - tau, cu, S) - S * 9.0 * tau * tau);
  }
  vec3 c = sat(lift(palAt(cu)), 2.0);
  float beat = u_pulse;
  // the bar: a rounded capsule with a crisp edge
  float ax = abs(x);
  float sd = length(vec2(ax, max(d - (h - bw * 0.5), 0.0))) - bw * 0.5;
  float inside = clamp(-sd / (0.8 * u_spx) + 0.5, 0.0, 1.0);
  float fy = clamp(d / max(h, 1.0), 0.0, 1.0);
  vec3 col = mix(c * 0.45, mix(c, HOT, 0.22), fy * fy);
  float tip = exp(-pow((d - h + bw * 0.35) / (S * 0.1 + 0.4 * u_spx), 2.0));
  float lvl = (0.75 + 0.3 * u_energy) * (1.0 + 0.7 * beat);
  add(col, inside * (0.75 + 1.0 * fy) * lvl);
  add(mix(c, HOT, 0.55), tip * inside * 1.3 * lvl);
  // soft light around the bar
  add(c, exp(-max(sd, 0.0) / (S * 0.45)) * 0.2 * (0.4 + 0.6 * fy) * lvl * (1.0 - inside));
  // the peak marker
  float py = d - (pk + S * 0.45);
  float pm = clamp((bw * 0.5 - ax) / (0.8 * u_spx) + 0.5, 0.0, 1.0) * exp(-py * py / (S * S * 0.008 + u_spx * u_spx));
  add(mix(c, HOT, 0.6), pm * 2.2 * lvl);
  // the base line the meter stands on
  add(mix(c, HOT, 0.3), exp(-d / (S * 0.12 + 0.5 * u_spx)) * 0.6 * lvl);
}`;

const sz = (o: LightOptions) => Math.max(1, o.thicknessPx, 8 * o.pxPerCss);

export const bars = kit2Style({
  id: "bars",
  name: "Bars",
  // Kick envelope trim, measured at 120 bpm: the meter lit through the tone curve read
  // .698 of a rise in its largest frame step at the shared 20 ms attack; a quicker attack lifts it.
  pulse: { attackMs: 16.5 },
  fs: FS,
  reach: (o) => sz(o) * 12.5,
  base: 0.05,
  bloom: 0.6,
  scale: 1,
});
