// "marquee": a Broadway marquee round the frame. A dark board edged by two thin lit rails holds a
// row of bulbs spaced evenly along each side, with a bulb sitting exactly in every corner. Each
// bulb is a glass globe in the album colour round a white-hot filament: lit bulbs burn with a warm
// halo that spills onto the board, dark ones are dim glass with a small highlight, and they warm
// up fast and cool down slowly like real incandescent bulbs. The row runs show patterns locked to
// the beat, changing every eight beats: a theatre chase that steps on each kick, a flip between
// odd and even bulbs, a wave rolling round the frame and a random sparkle. Every kick also flashes
// the whole row and sends a short star glint off the burning bulbs. HDR with bloom. Original
// shader, written for Nightglow.
import { kit2Style, type Kit2Ctx } from "../kit/kit2";
import type { LightOptions, LightRenderState } from "../kit/types";

const FS = `
// how lit bulb g of n is for pattern "mode" at the eased beat phase ph
float litAt(float g, float n, float ph, float mode) {
  if (mode < 0.5) {                     // theatre chase: every third bulb, stepping on the beat
    float x = fract((g - ph) / 3.0);
    return smoothstep(0.42, 0.0, min(x, 1.0 - x) * 3.0 - 0.15);
  }
  if (mode < 1.5) {                     // odd / even flip
    float x = 0.5 + 0.5 * cos(PI * (g - ph));
    return smoothstep(0.15, 0.95, x);
  }
  if (mode < 2.5) {                     // a wave rolling round the frame
    float x = 0.5 + 0.5 * cos(TAU * (g / max(n, 1.0) * 4.0 - u_t * 0.35 - ph * 0.25));
    return smoothstep(0.25, 1.0, x);
  }
  // random sparkle: a new set each beat, fading like a cooling filament
  float b = floor(ph + 0.5);
  float f = clamp(ph + 0.5 - b, 0.0, 1.0);
  return step(0.6, h1(g * 7.31 + b * 13.7)) * (0.5 + 0.5 * exp(-f * 2.5));
}

void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  if (d > S * 5.5) return;
  float flash = 0.0;
  // the flash cools over ~160 ms (lite: no bloom tail behind it, a touch slower still) so the
  // rim's fall reads like the other lights
#if LITE
  const float FR = 4.3;
#else
  const float FR = 4.4;
#endif
  for (int i = 0; i < 2; i++) flash += u_kicks[i].y * exp(-u_kicks[i].x * FR);
  flash = min(flash, 1.2);
  float y0 = S * 1.25;
  float P = S * 2.3;
  float W = u_res.x;
  float H = u_res.y;
  // which side, how far along it, how many bulbs it has, and the first bulb's global number
  float a, len, n, g0, N;
  if (RING) {
    float nt = max(1.0, floor((W - 2.0 * y0) / P + 0.5));
    float nr = max(1.0, floor((H - 2.0 * y0) / P + 0.5));
    N = 2.0 * (nt + nr);
    if (e.tang.x > 0.5)       { a = e.u;                 len = W; n = nt; g0 = 0.0; }
    else if (e.tang.y > 0.5)  { a = e.u - W;             len = H; n = nr; g0 = nt; }
    else if (e.tang.x < -0.5) { a = e.u - W - H;         len = W; n = nt; g0 = nt + nr; }
    else                      { a = e.u - 2.0 * W - H;   len = H; n = nr; g0 = 2.0 * nt + nr; }
  } else {
    a = e.u; len = W;
    n = max(1.0, floor((W - 2.0 * y0) / P + 0.5));
    g0 = 0.0; N = n + 1.0;
  }
  float sp = (len - 2.0 * y0) / n;
  float li = clamp(floor((a - y0) / sp + 0.5), 0.0, n);
  float mode = mod(floor(u_beats / 8.0), 4.0);
  vec3 rc = sat(lift(palAtS(e.u)), 1.3);

  // the board: a dark strip between two thin lit rails
  float r1 = (d - S * 0.18) / (S * 0.045 + 0.5 * u_spx);
  float r2 = (d - S * 2.32) / (S * 0.045 + 0.5 * u_spx);
  add(mix(rc, HOT, 0.25), (exp(-r1 * r1) + exp(-r2 * r2)) * (0.4 + 0.45 * flash));
  ink(0.5 * smoothstep(S * 0.22, S * 0.34, d) * (1.0 - smoothstep(S * 2.16, S * 2.28, d)));
  float spill = 0.0;
  vec3 spillC = vec3(0.0);

  for (int j = -1; j <= 1; j++) {
    float i = li + float(j);
    if (i < 0.0 || i > n) continue;
    float bu = y0 + i * sp;
    vec2 q = vec2(a - bu, d - y0);
    float r = length(q);
    float g = wr(g0 + i, N);
    float L = clamp(litAt(g, N, u_aux.x, mode) * (0.6 + 0.2 * u_energy + 0.7 * u_pulse) + 0.55 * flash, 0.0, 1.4);
    vec3 c = sat(lift(pal(g / N * (RING ? 1.0 : 0.8) + u_flow)), 1.5);
    float rb = S * 0.62;
    float disc = clamp((rb - r) / (0.7 * u_spx + S * 0.03) + 0.5, 0.0, 1.0);
    float tq = clamp(r / rb, 0.0, 1.0);
    // the glass globe: dim tinted glass when dark, a glowing bulb when lit
    add(mix(c, HOT, 0.1), disc * (0.1 + 0.85 * L) * (1.0 - 0.5 * tq * tq));
    add(mix(c, HOT, 0.3), exp(-r * r / (rb * rb * 0.28)) * 1.5 * L);
    // the filament: a white-hot point, a faint ember even when off
    float fil = exp(-r * r / (S * S * 0.01 + u_spx * u_spx));
    add(HOT, fil * (0.06 + 3.2 * L));
    // the bulb's halo on the board
    add(mix(c, HOT, 0.1), exp(-r / (S * 0.75)) * 0.3 * L);
    spill += exp(-r / (S * 1.6)) * L;
    spillC += c * exp(-r / (S * 1.6)) * L;
    // the socket ring: a dark collar so each bulb sits in the board
    float sk = (r - rb * 1.12) / (S * 0.06 + 0.6 * u_spx);
    ink(exp(-sk * sk) * 0.45);
    // a small highlight on the glass, seen when the bulb is dark
    vec2 hq = q - vec2(-0.3, -0.32) * rb;
    add(HOT, exp(-dot(hq, hq) / (S * S * 0.006 + 0.5 * u_spx * u_spx)) * 0.3 * (1.0 - min(L, 1.0)));
    // a short four-point glint off burning bulbs on the kick
    float gw = S * 0.022 + 0.4 * u_spx;
    float gl = S * (0.3 + 0.55 * flash);
    float star = exp(-abs(q.x) / gl) * exp(-q.y * q.y / (gw * gw)) + exp(-abs(q.y) / gl) * exp(-q.x * q.x / (gw * gw));
    add(mix(c, HOT, 0.6), star * L * L * (0.35 + 1.1 * flash));
  }
  // warm light spilling past the rails onto the desktop
  if (spill > 0.0) add(spillC / spill, spill * 0.06 * (1.0 + 0.8 * u_pulse) * smoothstep(S * 2.2, S * 2.6, d));
}`;

/** aux.x: the eased kick count the patterns step on (fast ease, so a step reads as a snap). */
function frame(st: LightRenderState, dt: number, ctx: Kit2Ctx) {
  const k = 1 - Math.exp(-Math.min(100, Math.max(0, dt)) / 60);
  if (Math.abs(st.kickCount - ctx.aux[1]) > 8) ctx.aux[0] = st.kickCount;
  ctx.aux[1] = st.kickCount;
  ctx.aux[0] += (st.kickCount - ctx.aux[0]) * k;
}

const sz = (o: LightOptions) => Math.max(1, o.thicknessPx, 8 * o.pxPerCss);

export const marquee = kit2Style({
  id: "marquee",
  name: "Marquee",
  // Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-235 ms):
  // bulb flashes ride on top and sharpen the rise, so a softer attack and a longer decay. liteAttack
  // keeps the lite attack at ~56 ms.
  pulse: { attackMs: 36, decayScale: 1.45, liteAttack: 1.56 },
  fs: FS,
  reach: (o) => sz(o) * 5.5,
  base: 0.03,
  bloom: 0.85,
  scale: 1,
  ink: true,
  frame,
});
