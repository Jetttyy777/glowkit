// Kit v2: the HDR edge-light pipeline. A kit2 style is still one fragment shader body plus a
// reach (same edge space as kit v1), but the light now goes through a real pipeline:
//
//   scene    the edge strips are shaded into an offscreen RGBA16F buffer at half (or less) of
//            the canvas resolution, in linear HDR: add() light can go far above 1
//   base     a shared ambient glow (core + long halo in the album palette, shimmer, breathing,
//            kick surge) is laid under every style, so the whole frame always reads as lit
//   trails   optional persistence: each frame keeps max(new light, last frame x decay), so
//            moving light leaves a fading streak while steady light stays exactly as bright
//   bloom    dual-Kawase mip chain (5 levels down, 4 up): wide soft light far past the strips,
//            surging on every kick and breathing with energy
//   tonemap  filmic shoulder on the peak channel (slope 1 at black, so faint halos stay visible;
//            hot light keeps its album hue, only very hot light bleeds to moonwhite), composited into whatever framebuffer the engine had bound, as
//            premultiplied alpha
//   lite     one pass straight into the canvas at 30 fps: no offscreen buffers, no bloom, no
//            trails, the style drops its extras under #if LITE
//   rest     master fade at 0: clear, free every offscreen buffer, return
//
// Colors only ever come from the palette texture. Everything is disposed with the renderer.

import { FULLSCREEN_VS, canRenderFloat, makeTexture, program, type Program } from "../gfx";
import { MOON_GLSL, moonGate } from "./moonwhite";
import { PALETTE_SLOTS, type LightOptions, type LightRenderState, type LightRenderer, type LightStyle } from "./types";

/** Kicks the shaders can see (newest first). */
export const KICKS = 8;
const CLOCK_WRAP = 8192;
const OLD_KICK = 1000;
const KICK_PEAK_MS = 90;
/** Bloom mip levels below the scene. */
const LEVELS = 5;
/** The scene buffer's longest side never exceeds this (4K screens shade at a third, not half). */
const SCENE_MAX = 1280;
/** Fireflies: one hot pixel can't blow up the whole bloom. */
const FIREFLY = 8;

export interface Kit2Ctx {
  t: number;
  mt: number;
  ring: boolean;
  len: number;
  width: number;
  height: number;
  aux: Float32Array;
}

export interface Kit2Spec {
  id: string;
  name: string;
  /** Trim of the shared kick envelope (see LightStyle.pulse). */
  pulse?: LightStyle["pulse"];
  /** GLSL ES 3.00 body: must define `void shade(E e)`, which add()s HDR light (1 = the base
   *  glow's core, a hot core can go to ~3-4). Helpers in the prelude below are in scope. */
  fs: string;
  /** How far in from the edge the style shades (canvas px). Bloom spreads past it. */
  reach(o: LightOptions): number;
  /** Shared ambient glow under the style (default 1, 0 = none). */
  base?: number;
  /** Persistence half-life in ms (default 0 = no trails). */
  trails?: number;
  /** Bloom multiplier (default 1). */
  bloom?: number;
  /** Scene buffer resolution vs the canvas (default 0.5). */
  scale?: number;
  /** Size calibration (default 1): scales the thickness the shader sees (u_th, so the base glow
   *  too) and the reach, so a style can match the scale of its v1 look at the same settings.
   *  A function of the options lets it follow glow the way the v1 halo did. */
  size?: number | ((o: LightOptions) => number);
  /** Exposure calibration (default 1): multiplies the light before tone mapping. A function of
   *  the options lets it even out how hard glow drives the bloom and base halo. */
  exposure?: number | ((o: LightOptions) => number);
  /** Ink (default off): the shader may also call ink(amount) to lay a soft dark veil (alpha
   *  with no light) over the desktop, e.g. the shadow of a ribbon, so a style still reads on a
   *  white cover where added light can't show. Not bloomed: shade it soft in the shader. */
  ink?: boolean;
  frame?(st: LightRenderState, dt: number, ctx: Kit2Ctx): void;
  kickPos?(ctx: Kit2Ctx): number;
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

/** Filmic shoulder + premultiplied sRGB out. Shared by the lite pass and the composite. Also
 *  brings the moonwhite constants (moonwhite.ts): u_moon, HOT / HOTN for the styles' highlights. */
const TONE = `
${MOON_GLSL}
float hashPx(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec4 toneOut(vec3 hdr) {
  vec3 x = max(hdr, 0.0);
  float peak = max(max(x.r, x.g), x.b);
  // Shoulder on the brightest channel only, so a hot album color stays that color instead of
  // every channel clipping to white; moonwhite (moonwhite.ts) comes only as a gentle bleed on very
  // hot light (MOONB: the old faint MOONWHITE on a silver palette, LIGHT_MOONWHITE on a colored one).
  float a = 1.0 - exp(-peak);
  if (a < 0.0012) return vec4(0.0);
  vec3 c = x / peak;
  c = mix(c, MOONB, clamp((peak - 1.6) * 0.1, 0.0, 0.3));
  // Colored cover: the hottest light (rims, lenses, seams, cores and their bloom) turns
  // lavender-white so it reads at normal size; the cooler skirt keeps the cover color.
  c = moonTone(c, peak);
  a = clamp(a + (hashPx(gl_FragCoord.xy) - 0.5) / 255.0, 0.0, 1.0);
  return vec4(pow(c, vec3(1.0 / 2.2)) * a, a);
}
// A dark veil under the light (spec.ink): alpha with no colour, faded with the light's gain.
vec4 inkOut(vec4 o, float k, float gain) {
  float v = (1.0 - exp(-max(k, 0.0))) * clamp(gain * 0.55, 0.0, 1.0);
  return vec4(o.rgb, o.a + v * (1.0 - o.a));
}
`;

const PRELUDE = `
precision highp float;
precision highp int;
in vec2 v_px;
out vec4 outColor;

uniform vec2 u_res;        // canvas px, origin top-left
uniform float u_mode;      // 0 all, 1 corners, 2 top, 3 bottom
uniform float u_len;       // px along the lit edges
uniform float u_cornerLen;
uniform float u_reach;
uniform float u_th;        // thickness px (x the style's size calibration)
uniform float u_size;      // the style's size calibration (1 = none)
uniform float u_px;        // canvas px per css px
uniform float u_spx;       // canvas px per shaded px (2 at half res, 1 in lite)
uniform float u_glow;
uniform float u_base;      // ambient glow amount
uniform float u_gain;      // lite only: brightness x fade
uniform float u_enc;       // scene encode scale (1 for float targets)
uniform float u_energy;
uniform float u_low;
uniform float u_pulse;
uniform float u_t;
uniform float u_mt;
uniform float u_flow;
uniform float u_drift;
uniform float u_beats;
uniform vec4 u_kicks[${KICKS}]; // newest first: age s, strength, seed, spot along the edge 0..1
uniform vec4 u_aux;
uniform sampler2D u_pal;

#define PI 3.14159265
#define TAU 6.28318531
#define RING (u_mode < 1.5)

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

float wr(float i, float n) { return n > 0.5 ? mod(i, n) : i; }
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
// fbm, periodic in x with period n cells (n = 0: not periodic). 0..1, mean 0.5.
float fbm(vec2 x, float n, int oct) {
  float s = 0.0;
  float a = 0.5;
  float w = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += a * vn2(x, n);
    w += a;
    x = x * 2.0 + vec2(0.0, 17.3);
    n *= 2.0;
    a *= 0.5;
  }
  return s / w;
}

// Gradient noise (smoother, more organic than value noise), periodic in x with period n cells
// (n = 0: not periodic). Roughly -0.5..0.5, mean 0.
float gn1(float x, float n) {
  float i = floor(x);
  float f = fract(x);
  float a = (h1(wr(i, n)) * 2.0 - 1.0) * f;
  float b = (h1(wr(i + 1.0, n)) * 2.0 - 1.0) * (f - 1.0);
  return mix(a, b, f * f * f * (f * (f * 6.0 - 15.0) + 10.0));
}
vec2 gg(vec2 i) { float a = h2(i) * TAU; return vec2(cos(a), sin(a)); }
float gn2(vec2 x, float n) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float i0 = wr(i.x, n);
  float i1 = wr(i.x + 1.0, n);
  float a = dot(gg(vec2(i0, i.y)), f);
  float b = dot(gg(vec2(i1, i.y)), f - vec2(1.0, 0.0));
  float c = dot(gg(vec2(i0, i.y + 1.0)), f - vec2(0.0, 1.0));
  float d = dot(gg(vec2(i1, i.y + 1.0)), f - vec2(1.0, 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
float gfbm(vec2 x, float n, int oct) {
  float s = 0.0;
  float a = 0.5;
  float w = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += a * gn2(x, n);
    w += a;
    x = x * 2.0 + vec2(0.0, 17.3);
    n *= 2.0;
    a *= 0.5;
  }
  return s / w;
}

struct E {
  float u;
  float d;
  float m;
  vec2 tang;
  vec2 nrm;
};

vec2 cellsOf(float u, float px) {
  if (RING) {
    float n = max(1.0, floor(u_len / px + 0.5));
    return vec2(u * n / u_len, n);
  }
  return vec2(u / px, 0.0);
}
float cellPx(vec2 c, float px) { return c.y > 0.5 ? u_len / c.y : px; }
float du(float a, float b) {
  float x = a - b;
  if (RING) x -= u_len * floor(x / u_len + 0.5);
  return x;
}
float wk(float lambda) {
  return RING ? TAU * max(1.0, floor(u_len / lambda + 0.5)) / u_len : TAU / lambda;
}

vec3 pal(float s) { return texture(u_pal, vec2(s, 0.5)).rgb; }
vec3 palAt(float u) { return pal(u / u_len * (RING ? 1.0 : 0.8) + u_flow); }
// The palette blurred over about a tenth of a lap: wide light never shows a hard color seam.
vec3 palS(float s) {
  return (pal(s - 0.05) + pal(s - 0.025) * 2.0 + pal(s) * 2.0 + pal(s + 0.025) * 2.0 + pal(s + 0.05)) * 0.125;
}
vec3 palAtS(float u) { return palS(u / u_len * (RING ? 1.0 : 0.8) + u_flow); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 sat(vec3 c, float k) { float l = luma(c); return max(mix(vec3(l), c, k), 0.0); }
// Same hue at a usable brightness: very dark covers still light up, and every palette color
// lands near the same luma so no one color dominates.
vec3 lift(vec3 c) { return c * clamp(0.16 / max(luma(c), 1e-4), 0.7, 5.0); }
// Smallest feature that still renders clean at the shading resolution.
float minPx(float px) { return max(px, 1.6 * u_spx); }

vec3 acc = vec3(0.0);
float accW = 1.0;
void add(vec3 c, float i) { acc += c * (i * accW); }
float inkAcc = 0.0;
void ink(float i) { inkAcc += i * accW; }

// ---- shared ambient glow (the album glow's shape, in HDR) ----
void baseGlow(E e) {
  if (u_base <= 0.0) return;
  float T = u_th;
  float core = T * 0.6 * (1.0 + 0.3 * u_pulse);
  float halo = (T * (2.2 + 2.6 * u_glow) + 6.0 * u_px * u_size) * (1.0 + 0.7 * u_pulse);
  float s = e.u / u_len * (RING ? 1.0 : 0.8);
  float sh = vn1(s * 7.0 + u_drift, RING ? 7.0 : 0.0) * 0.62 + vn1(s * 19.0 - u_drift * 1.6, RING ? 19.0 : 0.0) * 0.38;
  float shimmer = 0.75 + 0.5 * sh;
  float breathe = 0.5 + 0.42 * u_energy + 0.14 * u_low;
  vec3 cc = sat(lift(palAtS(e.u)), 1.15 + 0.3 * u_pulse);
  vec3 hc = sat(lift(palS(s + u_flow + 0.085)), 1.3 + 0.2 * u_pulse);
  float c = exp(-(e.d * e.d) / (core * core)) * (0.9 + 0.4 * u_pulse);
  float h = exp(-e.d / halo) * (0.12 + 0.55 * u_glow) * (1.0 + 1.1 * u_pulse);
#if LITE
  h *= 1.5; // no bloom in lite: the halo carries the softness on its own
#endif
  add(cc, c * u_base * shimmer * breathe);
  add(hc, h * u_base * shimmer * breathe);
}
`;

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
E lineAt(vec2 p) {
  E e;
  bool bottom = u_mode > 2.5;
  e.u = p.x;
  e.d = bottom ? u_res.y - p.y : p.y;
  e.tang = vec2(1.0, 0.0);
  e.nrm = vec2(0.0, bottom ? -1.0 : 1.0);
  e.m = mix(0.55, 1.0, smoothstep(0.0, u_res.x * 0.2, min(p.x, u_res.x - p.x)));
  return e;
}
float reachFade(float d) { return 1.0 - smoothstep(u_reach * 0.8, u_reach, d); }
void shadeAll(E e) { baseGlow(e); shade(e); }

void emit(float mask) {
  vec3 c = acc * mask;
#if LITE
  outColor = inkOut(toneOut(c * u_gain), inkAcc * mask, u_gain);
#else
  outColor = vec4(c * u_enc, inkAcc * mask);  // alpha carries the ink (read only with spec.ink)
#endif
}

void main() {
  vec2 p = v_px;
  if (!RING) {
    E e = lineAt(p);
    shadeAll(e);
    emit(e.m * reachFade(e.d));
    return;
  }
  int sh = p.y < u_res.y * 0.5 ? 0 : 2;
  int sv = p.x < u_res.x * 0.5 ? 3 : 1;
  float dh = sh == 0 ? p.y : u_res.y - p.y;
  float dv = sv == 3 ? p.x : u_res.x - p.x;
  float rf = reachFade(min(dh, dv));
  float k = 1.0 + 0.3 * min(dh, dv);
  float wh = smoothstep(-k, k, dv - dh);
  if (wh > 0.999 || wh < 0.001) {
    E e = sideAt(p, wh > 0.5 ? sh : sv);
    shadeAll(e);
    emit(e.m * rf);
    return;
  }
  E a = sideAt(p, sh);
  E b = sideAt(p, sv);
  accW = wh;
  shadeAll(a);
  accW = 1.0 - wh;
  shadeAll(b);
  emit(mix(b.m, a.m, wh) * rf);
}
`;

// ---- fullscreen passes (gl_FragCoord in the target's own px) ----
const DECAY_FS = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec2 u_size;
uniform float u_decay;
out vec4 outColor;
void main() {
  outColor = vec4(texture(u_src, gl_FragCoord.xy / u_size).rgb * u_decay, 1.0);
}`;

const DOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec2 u_texel; // source texel
uniform vec2 u_size;  // target px
uniform float u_clamp;
out vec4 outColor;
vec3 tap(vec2 uv) { return min(texture(u_src, uv).rgb, vec3(u_clamp)); }
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 o = u_texel;
  vec3 s = tap(uv) * 4.0;
  s += tap(uv + vec2(-o.x, -o.y));
  s += tap(uv + vec2(o.x, o.y));
  s += tap(uv + vec2(o.x, -o.y));
  s += tap(uv + vec2(-o.x, o.y));
  outColor = vec4(s * 0.125, 1.0);
}`;

const UP_FS = `#version 300 es
precision highp float;
uniform sampler2D u_src;  // the smaller level
uniform sampler2D u_add;  // this level's downsample
uniform vec2 u_texel;     // source texel
uniform vec2 u_size;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 o = u_texel;
  vec3 s = texture(u_src, uv + vec2(-2.0 * o.x, 0.0)).rgb;
  s += texture(u_src, uv + vec2(2.0 * o.x, 0.0)).rgb;
  s += texture(u_src, uv + vec2(0.0, -2.0 * o.y)).rgb;
  s += texture(u_src, uv + vec2(0.0, 2.0 * o.y)).rgb;
  s += texture(u_src, uv + vec2(-o.x, o.y)).rgb * 2.0;
  s += texture(u_src, uv + vec2(o.x, o.y)).rgb * 2.0;
  s += texture(u_src, uv + vec2(o.x, -o.y)).rgb * 2.0;
  s += texture(u_src, uv + vec2(-o.x, -o.y)).rgb * 2.0;
  outColor = vec4(s / 12.0 + texture(u_add, uv).rgb, 1.0);
}`;

const COMP_FS = `#version 300 es
precision highp float;
in vec2 v_px;
out vec4 outColor;
uniform vec2 u_res;
uniform float u_mode;
uniform float u_comp;     // composite depth px (bloom fades out before it)
uniform float u_gain;     // brightness x fade x breathing
uniform float u_bloomAmt;
uniform float u_ink;      // 1 = scene alpha is ink (spec.ink)
uniform float u_dec;      // 1 / scene encode
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
${TONE}
void main() {
  vec2 uv = vec2(v_px.x / u_res.x, 1.0 - v_px.y / u_res.y);
  float dd;
  if (u_mode < 1.5) dd = min(min(v_px.x, u_res.x - v_px.x), min(v_px.y, u_res.y - v_px.y));
  else dd = u_mode > 2.5 ? u_res.y - v_px.y : v_px.y;
  float bf = 1.0 - smoothstep(u_comp * 0.55, u_comp, dd);
  vec4 sc = texture(u_scene, uv);
  vec3 hdr = sc.rgb + texture(u_bloom, uv).rgb * (u_bloomAmt * bf);
  outColor = toneOut(hdr * (u_dec * u_gain));
  if (u_ink > 0.5) outColor = inkOut(outColor, sc.a, u_gain);
}`;

const MODE: Record<LightOptions["position"], number> = { all: 0, corners: 1, top: 2, bottom: 3 };

interface Target {
  tex: WebGLTexture;
  fb: WebGLFramebuffer;
  w: number;
  h: number;
}

function create(gl: WebGL2RenderingContext, spec: Kit2Spec): LightRenderer {
  const sceneSrc = (lite: boolean) => `#version 300 es\n#define LITE ${lite ? 1 : 0}\n${PRELUDE}\n${TONE}\n${spec.fs}\n${MAIN}`;
  // Everything compiles up front, so a shader that can't build fails create() readably.
  const progs = [program(gl, VS, sceneSrc(false)), program(gl, VS, sceneSrc(true))];
  const decayP = program(gl, FULLSCREEN_VS, DECAY_FS);
  const downP = program(gl, FULLSCREEN_VS, DOWN_FS);
  const upP = program(gl, FULLSCREEN_VS, UP_FS);
  const compP = program(gl, VS, COMP_FS);

  const prevAtCreate = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const probe = gl.createFramebuffer();
  const floatOk = canRenderFloat(gl, probe);
  gl.deleteFramebuffer(probe);
  gl.bindFramebuffer(gl.FRAMEBUFFER, prevAtCreate);
  const fmt = floatOk ? gl.RGBA16F : gl.RGBA8;
  const enc = floatOk ? 1 : 1 / FIREFLY; // RGBA8 can't hold HDR: store it scaled down

  const makeVao = () => {
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { vao, vbo, key: "", count: 0 };
  };
  const sceneG = makeVao();
  const compG = makeVao();
  const emptyVao = gl.createVertexArray();

  const pal = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, pal);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, PALETTE_SLOTS, 1, 0, gl.RGBA, gl.FLOAT, null);
  const palData = new Float32Array(PALETTE_SLOTS * 4);
  let palVersion = -1;
  let moon = 1; // u_moon: 0 on a silver palette (old whites), 1 on a colored one

  let width = 1;
  let height = 1;
  let reachPx = 1;

  const rect = (out: number[], x0: number, y0: number, x1: number, y1: number) => {
    if (x1 <= x0 || y1 <= y0) return;
    out.push(x0, y0, x1, y0, x0, y1, x0, y1, x1, y0, x1, y1);
  };
  /** Edge strips `depth` px deep; rebuilt only when the whole-pixel depth, size or position steps. */
  const strips = (g: ReturnType<typeof makeVao>, position: string, depth: number) => {
    const W = width;
    const H = height;
    const b = Math.max(1, Math.min(Math.ceil(depth), Math.floor(Math.min(W, H) / 2)));
    const key = `${W}x${H}:${position}:${b}`;
    if (key === g.key) return b;
    g.key = key;
    const v: number[] = [];
    if (position === "top") rect(v, 0, 0, W, b);
    else if (position === "bottom") rect(v, 0, H - b, W, H);
    else {
      rect(v, 0, 0, W, b);
      rect(v, 0, H - b, W, H);
      rect(v, 0, b, b, H - b);
      rect(v, W - b, b, W, H - b);
    }
    g.count = v.length / 2;
    gl.bindBuffer(gl.ARRAY_BUFFER, g.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    return b;
  };

  // ---- offscreen targets (made on demand, freed at rest / in lite / on resize) ----
  let targets: { scene: Target[]; down: Target[]; up: Target[]; key: string } | null = null;
  let cur = 0; // which scene target is this frame's (trails ping-pong)
  let trailFresh = true;

  const target = (w: number, h: number): Target => {
    const tex = makeTexture(gl, w, h, fmt);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex, fb, w, h };
  };
  const freeTargets = () => {
    if (!targets) return;
    for (const t of [...targets.scene, ...targets.down, ...targets.up]) {
      gl.deleteFramebuffer(t.fb);
      gl.deleteTexture(t.tex);
    }
    targets = null;
  };
  const trails = Math.max(0, spec.trails ?? 0);
  const sizeOf = (o: LightOptions) => (typeof spec.size === "function" ? spec.size(o) : (spec.size ?? 1));
  const expOf = (o: LightOptions) => (typeof spec.exposure === "function" ? spec.exposure(o) : (spec.exposure ?? 1));
  const sceneScale = () => Math.min(spec.scale ?? 0.5, SCENE_MAX / Math.max(width, height));
  const ensureTargets = () => {
    const s = sceneScale();
    const sw = Math.max(1, Math.round(width * s));
    const sh = Math.max(1, Math.round(height * s));
    const key = `${sw}x${sh}`;
    if (targets && targets.key === key) return targets;
    freeTargets();
    const scene = [target(sw, sh)];
    if (trails > 0) scene.push(target(sw, sh));
    const down: Target[] = [];
    const up: Target[] = [];
    let w = sw;
    let h = sh;
    for (let i = 0; i < LEVELS; i++) {
      w = Math.max(1, Math.ceil(w / 2));
      h = Math.max(1, Math.ceil(h / 2));
      down.push(target(w, h));
      if (i < LEVELS - 1) up.push(target(w, h));
    }
    targets = { scene, down, up, key };
    trailFresh = true;
    return targets;
  };

  const ctx: Kit2Ctx = { t: Math.random() * 100, mt: Math.random() * 100, ring: true, len: 1, width: 1, height: 1, aux: new Float32Array(4) };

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

  const fullscreen = (t: Target) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, t.w, t.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const bindTex = (unit: number, tex: WebGLTexture) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  };

  const sceneUniforms = (pr: Program, st: LightRenderState, spx: number, gain: number) => {
    const o = st.opts;
    const u = pr.u;
    gl.useProgram(pr.p);
    gl.uniform2f(u.u_res, width, height);
    gl.uniform1f(u.u_mode, MODE[o.position] ?? 0);
    gl.uniform1f(u.u_len, ctx.len);
    gl.uniform1f(u.u_cornerLen, o.position === "corners" ? Math.max(Math.min(width, height) * 0.11, 30 * o.pxPerCss) : 1);
    gl.uniform1f(u.u_reach, reachPx);
    const size = sizeOf(o);
    gl.uniform1f(u.u_th, Math.max(1, o.thicknessPx) * size);
    gl.uniform1f(u.u_size, size);
    gl.uniform1f(u.u_px, o.pxPerCss);
    gl.uniform1f(u.u_spx, spx);
    gl.uniform1f(u.u_glow, o.glow);
    gl.uniform1f(u.u_base, spec.base ?? 1);
    gl.uniform1f(u.u_gain, gain);
    gl.uniform1f(u.u_enc, enc);
    gl.uniform1f(u.u_energy, st.energy);
    gl.uniform1f(u.u_low, st.low);
    gl.uniform1f(u.u_pulse, st.pulse);
    gl.uniform1f(u.u_t, ctx.t);
    gl.uniform1f(u.u_mt, ctx.mt);
    gl.uniform1f(u.u_flow, ((st.flow % 1) + 1) % 1);
    gl.uniform1f(u.u_drift, st.drift % CLOCK_WRAP);
    gl.uniform1f(u.u_beats, st.kickCount % 4096);
    gl.uniform4fv(u.u_kicks, kickU);
    gl.uniform4fv(u.u_aux, ctx.aux);
    gl.uniform1f(u.u_moon, moon);
    bindTex(0, pal!);
    gl.uniform1i(u.u_pal, 0);
  };

  return {
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      freeTargets();
    },

    render(st, dt) {
      const out = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      const restore = () => gl.bindFramebuffer(gl.FRAMEBUFFER, out);
      if (st.intensity <= 0.001) {
        freeTargets();
        lastKicks = null;
        restore();
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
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

      reachPx = strips(sceneG, o.position, spec.reach(o) * sizeOf(o));

      if (palVersion !== st.colorsVersion) {
        for (let i = 0; i < PALETTE_SLOTS; i++) {
          palData[i * 4] = st.colors[i * 3];
          palData[i * 4 + 1] = st.colors[i * 3 + 1];
          palData[i * 4 + 2] = st.colors[i * 3 + 2];
          palData[i * 4 + 3] = 1;
        }
        gl.bindTexture(gl.TEXTURE_2D, pal);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PALETTE_SLOTS, 1, gl.RGBA, gl.FLOAT, palData);
        palVersion = st.colorsVersion;
        moon = moonGate(st.colors, spec.id);
      }

      const bright = 0.2 + 1.6 * Math.pow(o.brightness, 1.15);
      const gain = bright * st.intensity * (0.85 + 0.3 * st.energy) * expOf(o);
      gl.disable(gl.BLEND);

      if (o.lite) {
        // One pass, straight into the canvas.
        freeTargets();
        restore();
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        sceneUniforms(progs[1], st, 1, gain);
        gl.bindVertexArray(sceneG.vao);
        gl.drawArrays(gl.TRIANGLES, 0, sceneG.count);
        gl.bindVertexArray(null);
        return;
      }

      const T = ensureTargets();
      const scene = T.scene[trails > 0 ? cur : 0];
      const spx = width / scene.w;

      // 1. scene (+ persistence: max(new, last x decay))
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb);
      gl.viewport(0, 0, scene.w, scene.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindVertexArray(emptyVao);
      if (trails > 0 && !trailFresh) {
        const prev = T.scene[1 - cur];
        gl.useProgram(decayP.p);
        bindTex(0, prev.tex);
        gl.uniform1i(decayP.u.u_src, 0);
        gl.uniform2f(decayP.u.u_size, scene.w, scene.h);
        gl.uniform1f(decayP.u.u_decay, Math.pow(0.5, Math.min(100, Math.max(1, dt)) / trails));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.MAX);
        gl.blendFunc(gl.ONE, gl.ONE);
      }
      trailFresh = false;
      sceneUniforms(progs[0], st, spx, gain);
      gl.bindVertexArray(sceneG.vao);
      gl.drawArrays(gl.TRIANGLES, 0, sceneG.count);
      gl.disable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);

      // 2. bloom: down the mip chain, then back up summing every level
      gl.bindVertexArray(emptyVao);
      gl.useProgram(downP.p);
      gl.uniform1i(downP.u.u_src, 0);
      let src: Target = scene;
      for (let i = 0; i < LEVELS; i++) {
        const dst = T.down[i];
        bindTex(0, src.tex);
        gl.uniform2f(downP.u.u_texel, 1 / src.w, 1 / src.h);
        gl.uniform2f(downP.u.u_size, dst.w, dst.h);
        gl.uniform1f(downP.u.u_clamp, i === 0 ? FIREFLY * enc : 1e4);
        fullscreen(dst);
        src = dst;
      }
      gl.useProgram(upP.p);
      gl.uniform1i(upP.u.u_src, 0);
      gl.uniform1i(upP.u.u_add, 1);
      for (let i = LEVELS - 2; i >= 0; i--) {
        const dst = T.up[i];
        bindTex(0, src.tex);
        bindTex(1, T.down[i].tex);
        gl.uniform2f(upP.u.u_texel, 1 / src.w, 1 / src.h);
        gl.uniform2f(upP.u.u_size, dst.w, dst.h);
        fullscreen(dst);
        src = dst;
      }

      // 3. composite into the engine's framebuffer
      const minWH = Math.min(width, height);
      const compDepth = strips(compG, o.position, reachPx * 1.4 + 0.3 * minWH);
      restore();
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(compP.p);
      gl.uniform2f(compP.u.u_res, width, height);
      gl.uniform1f(compP.u.u_mode, MODE[o.position] ?? 0);
      gl.uniform1f(compP.u.u_comp, compDepth);
      gl.uniform1f(compP.u.u_gain, gain);
      const bloomAmt = (spec.bloom ?? 1) * (0.3 + 0.55 * o.glow) * (0.8 + 0.4 * st.energy) * (1 + 1.5 * st.pulse) / LEVELS;
      gl.uniform1f(compP.u.u_bloomAmt, bloomAmt);
      gl.uniform1f(compP.u.u_ink, spec.ink && floatOk ? 1 : 0);
      gl.uniform1f(compP.u.u_dec, 1 / enc);
      gl.uniform1f(compP.u.u_moon, moon);
      bindTex(0, scene.tex);
      bindTex(1, src.tex);
      gl.uniform1i(compP.u.u_scene, 0);
      gl.uniform1i(compP.u.u_bloom, 1);
      gl.bindVertexArray(compG.vao);
      gl.drawArrays(gl.TRIANGLES, 0, compG.count);
      gl.bindVertexArray(null);
      gl.activeTexture(gl.TEXTURE0);

      if (trails > 0) cur = 1 - cur;
    },

    dispose() {
      freeTargets();
      for (const pr of [...progs, decayP, downP, upP, compP]) gl.deleteProgram(pr.p);
      for (const g of [sceneG, compG]) {
        gl.deleteBuffer(g.vbo);
        gl.deleteVertexArray(g.vao);
      }
      gl.deleteVertexArray(emptyVao);
      gl.deleteTexture(pal);
    },
  };
}

/** Turned all the way down, a kit2 light renders on the straight part of its tone curve: the same
 *  pulse reads softer, its largest frame step ~0.55-0.67 of the rise and half-decay ~130-150 ms
 *  (measured at brightness 0) against ~0.75 / ~190 ms at full. So the envelope runs a faster attack and a
 *  longer decay as the brightness drops (envelope.ts, PulseTune.dimAttack / dimDecay); fitted
 *  at brightness 0 on the styles with a dark base (stardust). */
export const KIT2_DIM = { dimAttack: 0.65, dimDecay: 1.3 };

/** A LightStyle from a kit v2 spec (see the top of this file). */
export function kit2Style(spec: Kit2Spec): LightStyle {
  return { id: spec.id, name: spec.name, pulse: { ...KIT2_DIM, ...spec.pulse }, create: (gl) => create(gl, spec) };
}

/** Thickness in canvas px (never below 1). */
export const th = (o: LightOptions) => Math.max(1, o.thicknessPx);
