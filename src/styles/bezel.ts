// "bezel": a polished dark-chrome bezel round the screen. A narrow bevelled frame, flat across the
// middle and rounding off at both sides, mirrors a dark room with one long horizon light: deep
// black metal with one crisp silver line running along it, like a Y2K chrome trim. The reflection
// drifts slowly as if the frame tilts in the light, and every kick nudges the tilt a notch (eased),
// so the line glides and swells softly. Hats tick tiny glints along the line, the half-time snare
// sets one four-point star on it, and the drop sends a bright sheen racing both ways round the
// frame. The cover's lead colour tints the silver. HDR with bloom. Original shader, written for
// Nightglow.
import { CHROME_GLSL, groove } from "../kit/chrome";
import { kit2Style } from "../kit/kit2";
import type { LightOptions } from "../kit/types";

const FS = `${CHROME_GLSL}
// bevel profile: across x 0..1 -> facing slope -1..1 (flat in the middle, rounding at the sides)
float prof(float x) { float y = 2.0 * x - 1.0; return 0.7 * y * y * y + 0.3 * y; }
// where across the bevel (0..1) the slope equals h (Newton on the cubic)
float profInv(float h) {
  float y = clamp(h, -1.0, 1.0);
  for (int i = 0; i < 3; i++) y -= (0.7 * y * y * y + 0.3 * y - h) / (2.1 * y * y + 0.3);
  return clamp(0.5 + 0.5 * y, 0.0, 1.0);
}

void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  if (d > S * 4.5) return;
  float Wb = S * 1.15;
  float aw = awake();
  float de = dropEnv();
  float kick = min(u_pulse, 1.3);
  vec3 tint = chromeTint(palAtS(e.u), 0.55);
  // the tilt: a slow drift that varies round the frame, nudged a notch by every kick
  float s01 = e.u / u_len * (RING ? 1.0 : 0.8);
  float h = -0.3 + 0.2 * sin(s01 * TAU * 2.0 + u_t * 0.11 + u_aux.w * 0.45)
                 + 0.06 * sin(s01 * TAU * 5.0 - u_t * 0.07);
  float x = d / Wb;
  float aa = 0.6 * u_spx;
  float body = 1.0 - smoothstep(Wb - aa, Wb + aa, d);
  float lit = 1.0 + 0.35 * kick * (0.4 + 0.6 * aw) + 0.6 * de;
  if (body > 0.0) {
    float r = envRef(prof(min(x, 1.0)), h);
    add(tint, body * r * 1.15 * lit);
    // the hot middle of the horizon line goes to moonwhite
    float xh = profInv(h);
    float lq = (d - xh * Wb) / (S * 0.06 + 0.5 * u_spx);
    add(mix(tint, MW, 0.6), body * exp(-lq * lq) * 0.7 * lit);
    ink(body * 0.75);
    // hats: tiny glints ticking along the line, one per stretch of frame
    float hh = hats() * aw;
#if !LITE
    if (hh > 0.002) {
      float cl = S * 26.0;
      vec2 c = cellsOf(e.u, cl);
      float ci = floor(c.x);
      float hid = hatId();
      if (h1(wr(ci, c.y) * 7.13 + hid * 3.71) < 0.45) {
        float gu = (ci + 0.15 + 0.7 * h1(wr(ci, c.y) * 1.37 + hid * 9.1)) * cellPx(c, cl);
        vec2 q = vec2(du(e.u, gu), d - xh * Wb);
        add(mix(tint, MW, 0.7), star4(q, S * 0.7, S * 0.03 + 0.4 * u_spx) * hh * 1.4);
        add(MW, exp(-dot(q, q) / (S * S * 0.012)) * hh * 1.6);
      }
    }
#endif
  }
  // the chamfer: a fine bright edge on the inner side of the bezel
  float cq = (d - Wb) / (S * 0.045 + 0.5 * u_spx);
  add(mix(tint, MW, 0.3), exp(-cq * cq) * (0.35 + 0.2 * kick) * lit);
  // a faint glow off the frame onto the desktop
  spill(tint, d, Wb, S, (0.05 + 0.06 * kick * aw + 0.2 * de));
  // the half-time snare: one star on the line
  float sn = snareEnv() * aw;
  if (sn > 0.002) {
    float gu = h1(snareId() * 3.17 + 0.5) * u_len;
    vec2 q = vec2(du(e.u, gu), d - profInv(h) * Wb);
    add(mix(tint, MW, 0.75), star4(q, S * 1.6, S * 0.035 + 0.4 * u_spx) * sn * 1.6);
    add(MW, exp(-dot(q, q) / (S * S * 0.02)) * sn * 2.0);
  }
  // the drop: a sheen racing both ways round the frame
  float fr = dropFront(e.u, S * 9.0);
  if (fr > 0.001) {
    add(mix(tint, MW, 0.7), fr * body * 1.2);
    add(tint, fr * exp(-max(d - Wb, 0.0) / (S * 1.3)) * 0.5);
  }
}`;

const sz = (o: LightOptions) => Math.max(1, o.thicknessPx, 8 * o.pxPerCss);

export const bezel = kit2Style({
  id: "bezel",
  name: "Bezel",
  fs: FS,
  reach: (o) => sz(o) * 4.5,
  base: 0,
  bloom: 0.55,
  scale: 1,
  ink: true,
  frame: groove,
});
