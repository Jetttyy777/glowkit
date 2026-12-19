// Shared plumbing for the edge-light styles built on "edge space" (everything except glow, which
// keeps its own hand-tuned file). A kit style is one fragment shader body plus a reach; the kit
// owns everything else, the same way for every style:
//
//   geometry   only the edge strips are rasterized (ring of 4 quads, or 1 strip for top/bottom),
//              as deep as the style's reach, rebuilt only when the size / position / reach steps
//   palette    the engine's PALETTE_SLOTS table as a 60x1 texture, re-uploaded only on change
//   edge space each pixel gets e.u (px along the lit edges, continuous round the frame in the
//              all / corners modes, left->right for top / bottom) and e.d (px in from the edge),
//              plus the corner / taper mask, so a style never deals with the four sides itself
//   clocks     u_t (steady, speed-scaled) and u_mt (music clock: runs faster with energy and
//              surges on every kick), both from the same speed / energy / pulse the glow uses
//   kicks      the last 8 kicks (age, strength, seed, spot along the edge) for burst styles
//   lite       two programs: LITE 0 and LITE 1; a style drops layers / octaves under #if LITE
//
// Resting is the engine's: a style never runs a loop of its own, it only draws when asked, and
// clears to transparent when the master fade is at zero.

import { program, type Program } from "../gfx";
import { MOON_GLSL, moonGate } from "./moonwhite";
import { PALETTE_SLOTS, type LightOptions, type LightRenderState, type LightRenderer, type LightStyle } from "./types";

/** Kicks the shaders can see (newest first). */
export const KICKS = 8;
/** Clocks wrap here (s): keeps float precision in the shaders over a long session. */
const CLOCK_WRAP = 8192;
/** Ages past this are "long gone" (any burst has faded). */
const OLD_KICK = 1000;
/** A kick's strength keeps rising with the pulse for this long after it lands (ms): the engine's
 *  pulse eases up over a few frames. */
const KICK_PEAK_MS = 90;

export interface KitCtx {
  /** Steady clock (s), speed-scaled. */
  t: number;
  /** Music clock (s): faster with energy, surges on kicks. */
  mt: number;
  /** All / corners modes: edge space wraps round the frame. */
  ring: boolean;
  /** Canvas px along the lit edges: the perimeter (ring) or the width. */
  len: number;
  width: number;
  height: number;
  /** Free per-style values, sent as u_aux. */
  aux: Float32Array;
}

export interface KitSpec {
  id: string;
  name: string;
  /** GLSL ES 3.00 body (no #version): helpers below are in scope; must define `void shade(E e)`,
   *  which add()s light for one pixel (the kit's main calls it, then emits). */
  fs: string;
  /** How far in from the edge the style ever draws (canvas px). Bigger = more pixels shaded. */
  reach(o: LightOptions): number;
  /** Optional per-frame CPU step (after the clocks advanced); may write ctx.aux. */
  frame?(st: LightRenderState, dt: number, ctx: KitCtx): void;
  /** Where along the edge (0..1) a new kick lands. Default: anywhere. */
  kickPos?(ctx: KitCtx): number;
  /** Trim of the shared kick envelope (see LightStyle.pulse). */
  pulse?: LightStyle["pulse"];
}

const VS = `#version 300 es
layout(location = 0) in vec2 a_px;
uniform vec2 u_res;
out vec2 v_px;
void main() {
  v_px = a_px;
  vec2 ndc = a_px / u_res * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}`;

const PRELUDE = `
precision highp float;
precision highp int;
in vec2 v_px;
out vec4 outColor;

uniform vec2 u_res;        // canvas px, origin top-left
uniform float u_mode;      // 0 all, 1 corners, 2 top, 3 bottom
uniform float u_len;       // px along the lit edges (perimeter, or width)
uniform float u_cornerLen; // corners mode: arm fade px
uniform float u_reach;     // px the strips reach in (light fades out over its last 15%)
uniform float u_th;        // thickness px
uniform float u_px;        // canvas px per css px
uniform float u_glow;      // 0..1
uniform float u_gain;      // brightness x master fade
uniform float u_energy;    // 0..1 breathing
uniform float u_low;       // 0..1 low band
uniform float u_pulse;     // kick envelope 0..~1.25
uniform float u_t;         // steady clock s
uniform float u_mt;        // music clock s
uniform float u_flow;      // palette travel, fract
uniform float u_beats;     // kick count (mod 4096)
uniform vec4 u_kicks[${KICKS}]; // newest first: age s, strength, seed 0..1, spot along the edge 0..1
uniform vec4 u_aux;
uniform sampler2D u_pal;   // PALETTE_SLOTS x 1, linear RGB, REPEAT
${MOON_GLSL}
#define PI 3.14159265
#define TAU 6.28318531
#define RING (u_mode < 1.5)

// ---- hashes (integer, stable for large inputs) ----
uint hu(uint x) {
  x ^= x >> 16; x *= 0x7feb352du;
  x ^= x >> 15; x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}
uint hi(float v) { return uint(int(floor(v)) & 0x7fffffff); }
float h1(float n) { return float(hu(hi(n))) * (1.0 / 4294967296.0); }
float h2(vec2 p) { return float(hu(hi(p.x) * 1664525u + hu(hi(p.y) + 1013904223u))) * (1.0 / 4294967296.0); }
vec4 h4(vec2 p) {
  uint a = hu(hi(p.x) * 1664525u + hu(hi(p.y) + 1013904223u));
  uint b = hu(a + 0x9e3779b9u);
  uint c = hu(b + 0x9e3779b9u);
  uint d = hu(c + 0x9e3779b9u);
  return vec4(uvec4(a, b, c, d)) * (1.0 / 4294967296.0);
}

// Wrap a cell index to a period (n = 0: no wrap).
float wr(float i, float n) { return n > 0.5 ? mod(i, n) : i; }
// 1D / 2D value noise, periodic in x with period n cells (n = 0: not periodic).
float vn1(float x, float n) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(h1(wr(i, n)), h1(wr(i + 1.0, n)), f);
}
float vn2(vec2 x, float n) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float i0 = wr(i.x, n);
  float i1 = wr(i.x + 1.0, n);
  float a = h2(vec2(i0, i.y));
  float b = h2(vec2(i1, i.y));
  float c = h2(vec2(i0, i.y + 1.0));
  float d = h2(vec2(i1, i.y + 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// ---- edge space ----
struct E {
  float u;   // px along the lit edges
  float d;   // px in from the edge
  float m;   // corner / taper mask
  vec2 tang; // screen direction of +u
  vec2 nrm;  // screen direction of +d (inward)
};

E edgeAt(vec2 p) {
  float W = u_res.x;
  float H = u_res.y;
  E e;
  if (!RING) {
    e.u = p.x;
    bool bottom = u_mode > 2.5;
    e.d = bottom ? H - p.y : p.y;
    e.tang = vec2(1.0, 0.0);
    e.nrm = vec2(0.0, bottom ? -1.0 : 1.0);
    e.m = mix(0.55, 1.0, smoothstep(0.0, W * 0.2, min(p.x, W - p.x)));
    return e;
  }
  float dt = p.y, dr = W - p.x, db = H - p.y, dl = p.x;
  float fe;
  if (dt <= min(min(dr, db), dl)) {
    e.u = p.x; e.d = dt; fe = min(p.x, W - p.x);
    e.tang = vec2(1.0, 0.0); e.nrm = vec2(0.0, 1.0);
  } else if (dr <= min(db, dl)) {
    e.u = W + p.y; e.d = dr; fe = min(p.y, H - p.y);
    e.tang = vec2(0.0, 1.0); e.nrm = vec2(-1.0, 0.0);
  } else if (db <= dl) {
    e.u = W + H + (W - p.x); e.d = db; fe = min(p.x, W - p.x);
    e.tang = vec2(-1.0, 0.0); e.nrm = vec2(0.0, -1.0);
  } else {
    e.u = 2.0 * W + H + (H - p.y); e.d = dl; fe = min(p.y, H - p.y);
    e.tang = vec2(0.0, -1.0); e.nrm = vec2(1.0, 0.0);
  }
  e.m = u_mode > 0.5 ? exp(-fe / u_cornerLen) : 1.0;
  return e;
}

// Edge position in cells of about px each: .x = cell coordinate, .y = how many cells fit round
// the ring (a whole number, so patterns close seamlessly), 0 when nothing wraps.
vec2 cellsOf(float u, float px) {
  if (RING) {
    float n = max(1.0, floor(u_len / px + 0.5));
    return vec2(u * n / u_len, n);
  }
  return vec2(u / px, 0.0);
}
// The real cell size cellsOf used.
float cellPx(vec2 c, float px) { return c.y > 0.5 ? u_len / c.y : px; }
// Signed along-edge distance a - b (shortest way round the ring).
float du(float a, float b) {
  float x = a - b;
  if (RING) x -= u_len * floor(x / u_len + 0.5);
  return x;
}
// Wave number for a wavelength of about lambda px that closes round the ring.
float wk(float lambda) {
  return RING ? TAU * max(1.0, floor(u_len / lambda + 0.5)) / u_len : TAU / lambda;
}

// ---- color ----
vec3 pal(float s) { return texture(u_pal, vec2(s, 0.5)).rgb; }
// The palette at a spot on the edge: one lap round the frame, 0.8 of it across one edge (as glow).
vec3 palAt(float u) { return pal(u / u_len * (RING ? 1.0 : 0.8) + u_flow); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 sat(vec3 c, float k) { float l = luma(c); return max(mix(vec3(l), c, k), 0.0); }
// Very dark covers still give a visible light (same hue, lifted).
vec3 lift(vec3 c) { return c * clamp(0.09 / max(luma(c), 1e-4), 1.0, 4.0); }

// ---- output: add light, then emit once ----
vec3 accC = vec3(0.0);
vec3 accOld = vec3(0.0); // the same light with the old pure-white cores, for emit()'s brightness match
float accI = 0.0;
float accW = 1.0; // weight of the edge being shaded (corner cross-fade)
void add(vec3 c, float i) { accC += c * (i * accW); accOld += c * (i * accW); accI += i * accW; }
// A hot core: c mixed k toward the hot white (moonwhite.ts: HOTN, lifted by moonK on a colored
// cover; on a silver palette exactly the old mix(c, vec3(1.0), k)).
void addHot(vec3 c, float k, float i) {
  float w = i * accW;
  accC += mix(c, HOTN, moonK(k)) * w;
  accOld += mix(c, vec3(1.0), k) * w;
  accI += w;
}

void emit(float mask) {
  float I = accI * mask * u_gain;
  if (I < 0.0015) { outColor = vec4(0.0); return; }
  vec3 c = accC / max(accI, 1e-5);
  // Same soft knee as glow: faint light stays faint, a big hit approaches opaque slowly.
  float x = I * 1.35;
  float a = 1.0 - 1.0 / (1.0 + x + 0.5 * x * x);
  a = clamp(a + (h2(v_px * 7.0) - 0.5) / 255.0, 0.0, 1.0);
  vec3 srgb = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  // Brightness match (as glow): a moonwhite core shows at the old white core's display luma.
  // On a silver palette accOld == accC, so the ratio is exactly 1.
  vec3 srgbOld = pow(clamp(accOld / max(accI, 1e-5), 0.0, 1.0), vec3(1.0 / 2.2));
  a = min(1.0, a * (luma(srgbOld) + 1e-4) / (luma(srgb) + 1e-4));
  outColor = vec4(srgb * a, a);
}
`;

// After the style's shade(): near a corner's diagonal the two sides' edge spaces meet as mirror
// images, which would show as a hard seam. A thin band along the diagonal shades both sides and
// cross-fades them; everywhere else a pixel is shaded once.
const MAIN = `
E sideAt(vec2 p, int s) {
  float W = u_res.x;
  float H = u_res.y;
  E e;
  float fe;
  if (s == 0) {
    e.u = p.x; e.d = p.y; fe = min(p.x, W - p.x);
    e.tang = vec2(1.0, 0.0); e.nrm = vec2(0.0, 1.0);
  } else if (s == 1) {
    e.u = W + p.y; e.d = W - p.x; fe = min(p.y, H - p.y);
    e.tang = vec2(0.0, 1.0); e.nrm = vec2(-1.0, 0.0);
  } else if (s == 2) {
    e.u = W + H + (W - p.x); e.d = H - p.y; fe = min(p.x, W - p.x);
    e.tang = vec2(-1.0, 0.0); e.nrm = vec2(0.0, -1.0);
  } else {
    e.u = 2.0 * W + H + (H - p.y); e.d = p.x; fe = min(p.y, H - p.y);
    e.tang = vec2(0.0, -1.0); e.nrm = vec2(1.0, 0.0);
  }
  e.m = u_mode > 0.5 ? exp(-fe / u_cornerLen) : 1.0;
  return e;
}

// Safety net: whatever a style draws fades out before the strip ends, never a hard inner edge.
float reachFade(float d) { return 1.0 - smoothstep(u_reach * 0.85, u_reach, d); }

void main() {
  vec2 p = v_px;
  if (!RING) {
    E e = edgeAt(p);
    shade(e);
    emit(e.m * reachFade(e.d));
    return;
  }
  int sh = p.y < u_res.y * 0.5 ? 0 : 2;
  int sv = p.x < u_res.x * 0.5 ? 3 : 1;
  float dh = sh == 0 ? p.y : u_res.y - p.y;
  float dv = sv == 3 ? p.x : u_res.x - p.x;
  float rf = reachFade(min(dh, dv));
  float k = 1.0 + 0.3 * min(dh, dv);
  float wh = smoothstep(-k, k, dv - dh); // 1: the horizontal side owns it
  if (wh > 0.999 || wh < 0.001) {
    E e = sideAt(p, wh > 0.5 ? sh : sv);
    shade(e);
    emit(e.m * rf);
    return;
  }
  E a = sideAt(p, sh);
  E b = sideAt(p, sv);
  accW = wh;
  shade(a);
  accW = 1.0 - wh;
  shade(b);
  emit(mix(b.m, a.m, wh) * rf);
}
`;

const MODE: Record<LightOptions["position"], number> = { all: 0, corners: 1, top: 2, bottom: 3 };

function create(gl: WebGL2RenderingContext, spec: KitSpec): LightRenderer {
  const build = (lite: boolean): Program =>
    program(gl, VS, `#version 300 es\n#define LITE ${lite ? 1 : 0}\n${PRELUDE}\n${spec.fs}\n${MAIN}`);
  // Both up front, so a shader that can't compile fails create() with a readable message.
  const progs = [build(false), build(true)];

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, PALETTE_SLOTS, 1, 0, gl.RGBA, gl.FLOAT, null);
  const texData = new Float32Array(PALETTE_SLOTS * 4);
  let texVersion = -1;
  let moon = 1; // u_moon: 0 on a silver palette (old whites), 1 on a colored one

  let width = 1;
  let height = 1;
  let geomW = 0;
  let geomH = 0;
  let geomPos = "";
  let geomB = -1;
  let vertCount = 0;
  let reachPx = 1;

  const rect = (out: number[], x0: number, y0: number, x1: number, y1: number) => {
    if (x1 <= x0 || y1 <= y0) return;
    out.push(x0, y0, x1, y0, x0, y1, x0, y1, x1, y0, x1, y1);
  };
  const buildGeometry = (position: string, reach: number) => {
    const W = width;
    const H = height;
    const b = Math.max(1, Math.min(Math.ceil(reach), Math.floor(Math.min(W, H) / 2)));
    if (b === geomB && W === geomW && H === geomH && position === geomPos) return;
    geomW = W;
    geomH = H;
    geomPos = position;
    geomB = b;
    reachPx = b;
    const v: number[] = [];
    if (position === "top") rect(v, 0, 0, W, b);
    else if (position === "bottom") rect(v, 0, H - b, W, H);
    else {
      rect(v, 0, 0, W, b);
      rect(v, 0, H - b, W, H);
      rect(v, 0, b, b, H - b);
      rect(v, W - b, b, W, H - b);
    }
    vertCount = v.length / 2;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  };

  const ctx: KitCtx = {
    t: Math.random() * 100,
    mt: Math.random() * 100,
    ring: true,
    len: 1,
    width: 1,
    height: 1,
    aux: new Float32Array(4),
  };

  // Kick ring, newest first: [age-anchor ms, strength, seed, pos] per slot.
  const kickAt = new Float64Array(KICKS).fill(-1e12);
  const kickStr = new Float32Array(KICKS);
  const kickSeed = new Float32Array(KICKS);
  const kickPos = new Float32Array(KICKS);
  const kickU = new Float32Array(KICKS * 4);
  let lastKicks: number | null = null;

  const pushKick = (now: number, strength: number) => {
    for (let i = KICKS - 1; i > 0; i--) {
      kickAt[i] = kickAt[i - 1];
      kickStr[i] = kickStr[i - 1];
      kickSeed[i] = kickSeed[i - 1];
      kickPos[i] = kickPos[i - 1];
    }
    kickAt[0] = now;
    kickStr[0] = strength;
    kickSeed[0] = Math.random();
    kickPos[0] = spec.kickPos ? spec.kickPos(ctx) : Math.random();
  };

  return {
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      geomB = -1;
    },

    render(st, dt) {
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (st.intensity <= 0.001) {
        lastKicks = null; // the next start takes its own count as the baseline
        return;
      }

      const o = st.opts;
      const now = st.timeMs;
      const s = Math.min(100, Math.max(0, dt)) / 1000;
      const speedK = 0.35 + 1.3 * o.speed;
      ctx.t = (ctx.t + s * speedK) % CLOCK_WRAP;
      ctx.mt = (ctx.mt + s * speedK * (0.55 + 0.7 * st.energy) * (1 + 1.6 * st.pulse)) % CLOCK_WRAP;
      ctx.ring = o.position === "all" || o.position === "corners";
      ctx.len = ctx.ring ? 2 * (width + height) : width;
      ctx.width = width;
      ctx.height = height;

      // Kicks: one slot per new kick (at most 2 a frame, like the engine), strength follows the
      // pulse up for a few frames.
      if (lastKicks === null || st.kickCount < lastKicks) lastKicks = st.kickCount;
      const fresh = Math.min(2, st.kickCount - lastKicks);
      for (let i = 0; i < fresh; i++) pushKick(now, st.pulse);
      lastKicks = st.kickCount;
      if (now - kickAt[0] < KICK_PEAK_MS) kickStr[0] = Math.max(kickStr[0], st.pulse);
      for (let i = 0; i < KICKS; i++) {
        kickU[i * 4] = Math.min(OLD_KICK, Math.max(0, (now - kickAt[i]) / 1000));
        kickU[i * 4 + 1] = kickStr[i];
        kickU[i * 4 + 2] = kickSeed[i];
        kickU[i * 4 + 3] = kickPos[i];
      }

      spec.frame?.(st, dt, ctx);

      buildGeometry(o.position, spec.reach(o));
      if (vertCount === 0) return;

      if (texVersion !== st.colorsVersion) {
        for (let i = 0; i < PALETTE_SLOTS; i++) {
          texData[i * 4] = st.colors[i * 3];
          texData[i * 4 + 1] = st.colors[i * 3 + 1];
          texData[i * 4 + 2] = st.colors[i * 3 + 2];
          texData[i * 4 + 3] = 1;
        }
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PALETTE_SLOTS, 1, gl.RGBA, gl.FLOAT, texData);
        texVersion = st.colorsVersion;
        moon = moonGate(st.colors, spec.id);
      }

      const { p, u } = progs[o.lite ? 1 : 0];
      const bright = 0.2 + 1.6 * Math.pow(o.brightness, 1.15);
      gl.useProgram(p);
      gl.uniform2f(u.u_res, width, height);
      gl.uniform1f(u.u_mode, MODE[o.position] ?? 0);
      gl.uniform1f(u.u_len, ctx.len);
      gl.uniform1f(u.u_cornerLen, o.position === "corners" ? Math.max(Math.min(width, height) * 0.11, 30 * o.pxPerCss) : 1);
      gl.uniform1f(u.u_reach, reachPx);
      gl.uniform1f(u.u_th, Math.max(1, o.thicknessPx));
      gl.uniform1f(u.u_px, o.pxPerCss);
      gl.uniform1f(u.u_glow, o.glow);
      gl.uniform1f(u.u_gain, bright * st.intensity);
      gl.uniform1f(u.u_energy, st.energy);
      gl.uniform1f(u.u_low, st.low);
      gl.uniform1f(u.u_pulse, st.pulse);
      gl.uniform1f(u.u_t, ctx.t);
      gl.uniform1f(u.u_mt, ctx.mt);
      gl.uniform1f(u.u_flow, ((st.flow % 1) + 1) % 1);
      gl.uniform1f(u.u_beats, st.kickCount % 4096);
      gl.uniform4fv(u.u_kicks, kickU);
      gl.uniform4fv(u.u_aux, ctx.aux);
      gl.uniform1f(u.u_moon, moon);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(u.u_pal, 0);

      gl.disable(gl.BLEND); // strips never overlap; we write premultiplied pixels directly
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, vertCount);
      gl.bindVertexArray(null);
    },

    dispose() {
      for (const pr of progs) gl.deleteProgram(pr.p);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteTexture(tex);
    },
  };
}

/** A LightStyle from a kit spec (see the top of this file). */
export function kitStyle(spec: KitSpec): LightStyle {
  return { id: spec.id, name: spec.name, pulse: spec.pulse, create: (gl) => create(gl, spec) };
}

/** Thickness in canvas px (never below 1). */
export const th = (o: LightOptions) => Math.max(1, o.thicknessPx);
/** Particle scale: the thickness, but never so small a shape turns into a dot. */
export const sz = (o: LightOptions) => Math.max(th(o), 8 * o.pxPerCss);
