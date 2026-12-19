// "fire": a living wall of fine flame along the edge, built on the v2 look (dense domain-warped
// turbulence, a temperature ramp from the album color, a dimmer back layer). Now with a design:
// a thin white-hot ember seam burns right on the edge, the fringe stays low and calm in quiet
// parts and gathers into a few slowly wandering taller zones, and every kick launches a flame
// surge that runs outward along the edge from where it landed (two fronts) and throws a few
// bright, long-lived embers. Original shader, written for Nightglow.
import { kit2Style, th } from "../kit/kit2";

const FS = `
// Kick surges: two fronts running outward from each kick's spot, plus a short local burst.
float fireSurge(float u) {
  float f = 0.0;
  for (int k = 0; k < 4; k++) {
    vec4 q = u_kicks[k];
    if (q.x > 1.6) continue;
    float x = abs(du(u, q.w * u_len));
    float r = q.x * u_th * 95.0;
    float w = u_th * (7.0 + 9.0 * q.x);
    float a = (x - r) / w;
    float b = x / (u_th * 9.0);
    f += q.y * exp(-q.x * 2.1) * (exp(-a * a) + 0.8 * exp(-b * b) * exp(-q.x * 5.0));
  }
  return min(f, 1.6);
}
void shade(E e) {
  float T = u_th;
  float t = u_mt;
  float d = e.d;
  vec3 A = lift(palAtS(e.u));
  vec3 B = lift(palAtS(e.u + u_len * 0.12));
  float sg = fireSurge(e.u);
  // a few slowly wandering taller zones, so the wall has rhythm instead of an even fringe
  vec2 cZ = cellsOf(e.u, T * 60.0);
  float zone = smoothstep(0.3, 0.85, fbm(vec2(cZ.x + t * 0.04, t * 0.07), cZ.y, 2));
  vec2 cT = cellsOf(e.u, T * 8.0);
  float tongue = fbm(vec2(cT.x, t * 0.3), cT.y, 2);
  float H = T * (2.2 + 3.2 * u_energy + 2.4 * u_pulse + 5.5 * sg) * (0.45 + 1.0 * tongue) * (0.7 + 0.75 * zone);
  float S = T * 1.5;
  vec2 c = cellsOf(e.u, S);
  float y = d / (S * 2.4);
  float rise = t * 1.5;
#if LITE
  float n = fbm(vec2(c.x, y - rise), c.y, 3);
#else
  vec2 cw = cellsOf(e.u, S * 2.0);
  float wx = fbm(vec2(cw.x + 3.1, y * 0.6 - rise * 0.6), cw.y, 3);
  float wy = fbm(vec2(cw.x + 7.7, y * 0.6 - rise * 0.6 + 4.2), cw.y, 3);
  float n = fbm(vec2(c.x + (wx - 0.5) * 2.2, y - rise + (wy - 0.5) * 1.4), c.y, 4);
#endif
  float r = d / max(H, 1.0);
  float f = 1.0 - r + (n - 0.5) * (0.5 + 1.3 * r);
  float flame = smoothstep(0.0, 0.14, f);
  float heat = smoothstep(0.1, 1.0, f);
  vec3 deep = sat(B, 1.9) * 0.45;
  vec3 mid = sat(A, 1.6);
  vec3 hot = hotCore(sat(A, 1.4), 0.14);
  vec3 col = heat < 0.5 ? mix(deep, mid, heat * 2.0) : mix(mid, hot, heat * 2.0 - 1.0);
  float I = flame * (0.2 + 0.62 * heat + 0.75 * heat * heat * heat);
  add(col, I * (0.62 + 0.35 * u_energy + 0.3 * u_pulse + 0.35 * sg));

  // the ember seam: a thin white-hot line right on the edge, flickering with the flame above it
  float ws = minPx(T * 0.2);
  float ys = d / ws;
  float seamF = 0.75 + 0.25 * n;
  add(hotCore(sat(A, 1.3), 0.55), exp(-ys * ys) * seamF * (0.75 + 0.3 * u_energy + 0.5 * u_pulse + 0.4 * sg));
  add(sat(A, 1.5), exp(-d / (T * 0.9)) * 0.22 * seamF);
#if !LITE
  float S2 = T * 3.6;
  vec2 c2 = cellsOf(e.u, S2);
  float n2 = fbm(vec2(c2.x + 11.0, d / S2 - t * 1.15), c2.y, 3);
  float f2 = 1.0 - d / max(H * 1.4, 1.0) + (n2 - 0.5) * 1.0;
  float back = smoothstep(0.0, 0.55, f2) * (1.0 - 0.7 * flame);
  add(sat(B, 1.8) * 0.7, back * 0.26);
  // embers: fewer, brighter, longer-lived; surges throw extra ones
  float SC = T * 3.4;
  vec2 cs = cellsOf(e.u, SC);
  float csz = cellPx(cs, SC);
  float rr = minPx(T * 0.24);
  for (int k = -1; k <= 1; k++) {
    float ci = floor(cs.x) + float(k);
    float cid = wr(ci, cs.y);
    vec4 q0 = h4(vec2(cid, 3.0));
    float life = 1.5 + 1.6 * q0.x;
    float ph = t * 0.6 / life + q0.y * 7.0;
    float gen = floor(ph);
    float a = fract(ph);
    vec4 q = h4(vec2(cid, gen + 11.0));
    if (q.x > 0.14 + 0.2 * u_energy + 0.45 * fireSurge(ci * csz)) continue;
    float top = T * (7.0 + 13.0 * q.y);
    float sy = a * top;
    float sx = (ci + 0.2 + 0.6 * q.z) * csz + sin(a * 6.0 + q.w * TAU) * T * 1.2 + a * T * 4.0 * (q.w - 0.5);
    float dx = du(e.u, sx);
    float dy = d - sy;
    float g = exp(-(dx * dx + dy * dy) / (rr * rr));
    float fade = smoothstep(0.0, 0.06, a) * pow(1.0 - a, 1.4);
    vec3 ec = mix(hotCore(sat(A, 1.3), 0.45), sat(B, 1.6), a * 0.7);
    add(ec, g * fade * 3.4);
  }
#endif
}`;

export const fire = kit2Style({
  id: "fire",
  name: "Fire",
  // Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-215 ms):
  // its flame tongues (exp -2.1 / -5 kick age) lag the pulse: quicker attack, a touch longer decay.
  pulse: { attackMs: 16, decayScale: 1.05 },
  fs: FS,
  reach: (o) => th(o) * (21 + 5 * o.glow),
  base: 0.3,
  trails: 60,
  bloom: 0.25,
  size: (o) => 0.24 * (0.6 + o.glow),
  exposure: 0.62,
});
