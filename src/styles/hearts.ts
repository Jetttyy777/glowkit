// "hearts": small hearts float up off a soft glowing edge, swaying as they rise and fading out,
// and every heart beats with the kick (a quick swell). Hearts stay upright on screen on every
// side of the frame. Original shader, written for Nightglow.
import { kitStyle, sz } from "../kit/kit1";

const FS = `
float dot2(vec2 v) { return dot(v, v); }
// Signed distance to a heart, point at the origin, lobes up (+y), about 1.2 wide and 1.1 tall.
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - 0.35355339;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  add(palAt(e.u), (0.22 + 0.45 * u_pulse) * exp(-d / (S * (0.4 + 0.5 * u_glow))));
#if LITE
  const int LAYERS = 1;
#else
  const int LAYERS = 2;
#endif
  for (int l = 0; l < LAYERS; l++) {
    float fl = float(l);
    float cell = S * 4.2;
    vec2 cu = cellsOf(e.u + fl * 1234.5, cell);
    float cs = cellPx(cu, cell);
    float ci = floor(cu.x);
    for (int j = -1; j <= 1; j++) {
      float id = ci + float(j);
      float hid = wr(id, cu.y) + fl * 977.0;
      vec4 r0 = h4(vec2(hid, 3.0));
      float period = 2.8 + 1.8 * r0.x;
      float cyc = u_mt / period + r0.y;
      float gen = floor(cyc);
      float ph = fract(cyc);
      vec4 r = h4(vec2(hid, gen + 50.0));
      if (r.x < 0.4) continue;                       // not every cell every round
      float size = S * (0.75 + 0.45 * r.y) * (1.0 + 0.3 * u_pulse);
      float sway = sin(ph * 5.0 + r.z * TAU);
      float cu0 = (id + 0.5 + 0.35 * (r.w - 0.5)) * cs + sway * S * 0.6;
      float cd0 = S * 0.5 + ph * S * 6.5 + size * 0.55;
      vec2 q = vec2(cu.x * cs - cu0, d - cd0);
      // edge space -> screen, y up: hearts stay upright on every side
      vec2 sc = q.x * e.tang + q.y * e.nrm;
      sc.y = -sc.y;
      float ang = sway * 0.22;
      float ca = cos(ang), sa = sin(ang);
      sc = vec2(ca * sc.x - sa * sc.y, sa * sc.x + ca * sc.y);
      vec2 hp = sc / size + vec2(0.0, 0.55);
      float sd = sdHeart(hp) * size;
      float fade = smoothstep(0.0, 0.12, ph) * (1.0 - smoothstep(0.55, 1.0, ph));
      float fill = smoothstep(1.0, -1.0, sd);
      float rim = exp(-max(sd, 0.0) / (S * 0.3)) * (0.3 + 0.45 * u_glow);
      // colored cover: a bigger moonwhite glint (the old one is ~1 px at normal viewing size)
      float shine = smoothstep(mix(0.45, 0.7, u_moon), 0.0, length(hp - vec2(-0.28, 0.8))) * fill;
      vec3 col = sat(lift(pal(r.z * 0.5 + u_flow)), 1.25);
      addHot(col, 0.45 * shine, (fill * (1.75 + 0.6 * u_pulse) + rim) * fade);
    }
  }
}`;

export const hearts = kitStyle({
  id: "hearts",
  name: "Hearts",
  // Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-215 ms):
  // the hearts' pop is soft and short: quicker attack, longer decay.
  pulse: { attackMs: 18, decayScale: 1.2 },
  fs: FS,
  reach: (o) => sz(o) * 9.5,
});
