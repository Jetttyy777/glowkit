// "fireworks": every kick bursts a firework just in from the edge: a white flash, then sparks
// fly out, slow down, fall back toward the edge and crackle out. Harder kicks make bigger,
// fuller bursts. A thin launch line along the edge flashes with each kick. Original shader,
// written for Nightglow.
//
// Cheap per pixel: per burst it only looks at the one spark whose angle it's nearest to.
import { kitStyle, sz, type KitCtx } from "../kit/kit1";

const FS = `
void shade(E e) {
  float S = max(u_th, 8.0 * u_px);
  float d = e.d;
  add(palAt(e.u), (0.06 + 0.5 * u_pulse) * exp(-d / (S * 0.5)));
#if LITE
  const float K = 14.0;
#else
  const float K = 22.0;
#endif
  for (int i = 0; i < 8; i++) {
    vec4 k = u_kicks[i];
    float age = k.x;
    if (age > 2.4) continue;
    float big = smoothstep(0.55, 1.1, k.y);
    float R = S * (3.4 + 3.2 * big);
    vec2 c = vec2(k.w * u_len, S * (2.0 + 1.2 * k.z) + R * 0.55);
    vec2 q = vec2(du(e.u, c.x), d - c.y);
    q.y += S * 1.2 * age * age;                 // gravity: the burst sinks back toward the edge
    float rr = R * (1.0 - exp(-age * 3.0));
    float dist = length(q);
    if (dist > rr + S * 2.5) continue;
    vec3 col = sat(lift(pal(k.z + u_flow)), 1.3);
    float life = exp(-age * 1.1) * smoothstep(2.4, 1.6, age);
    // nearest spark by angle
    float kk = floor(K * (0.65 + 0.35 * big));
    float rot = k.z * TAU;
    float ang = atan(q.y, q.x);
    float j = floor((ang - rot) / TAU * kk + 0.5);
    float aj = rot + (j + (h1(j + k.z * 9973.0) - 0.5) * 0.35) / kk * TAU;
    vec2 dir = vec2(cos(aj), sin(aj));
    float rj = rr * (0.8 + 0.2 * h1(j * 7.0 + k.z * 313.0));
    float trail = max(rj * (0.2 + 0.55 * exp(-age * 2.2)), S * 0.2);
    float along = dot(q, dir);
    float side = q.x * dir.y - q.y * dir.x;
    float off = along - clamp(along, rj - trail, rj);
    float t01 = clamp((along - (rj - trail)) / trail, 0.0, 1.0);
    float w = S * (0.12 + 0.05 * big);
    float r2 = off * off + side * side;
    float spark = (exp(-r2 / (w * w)) + 0.3 * exp(-r2 / (w * w * 9.0))) * mix(0.12, 1.0, t01 * t01);
    float crackle = age > 0.8 ? step(0.35, h1(j * 3.0 + floor(age * 16.0) * 17.0 + k.z * 77.0)) : 1.0;
    float flash = exp(-age * 10.0) * exp(-dist * dist / (S * S * 2.0));
    float smoke = exp(-abs(dist - rr) / (S * 1.4)) * (0.05 + 0.1 * u_glow);
    float b = 0.8 + 0.6 * big;
    addHot(col, 0.45 * t01 * t01, spark * crackle * life * b * 2.6);
    addHot(col, 0.6, flash * 2.6 * b);
    add(col, smoke * life);
  }
}`;

/** Bursts land anywhere along the edge, but not folded round a corner. */
function kickPos(ctx: KitCtx): number {
  if (!ctx.ring) return 0.06 + 0.88 * Math.random();
  const W = ctx.width;
  const H = ctx.height;
  const keep = Math.min(W, H) * 0.12;
  for (let tries = 0; tries < 8; tries++) {
    const u = Math.random() * ctx.len;
    const corners = [0, W, W + H, 2 * W + H, ctx.len];
    if (corners.every((c) => Math.abs(u - c) > keep)) return u / ctx.len;
  }
  return W * 0.5 / ctx.len;
}

export const fireworks = kitStyle({
  id: "fireworks",
  name: "Fireworks",
  // Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-215 ms):
  // bursts swell a frame after the kick: a touch quicker attack and longer decay.
  pulse: { attackMs: 18, decayScale: 1.05 },
  fs: FS,
  reach: (o) => sz(o) * 14.5,
  kickPos,
});
