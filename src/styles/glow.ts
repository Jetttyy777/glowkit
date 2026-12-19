// "glow": the default album glow. The screen's own edge lights up in the album's colours: a crisp
// hot rim right on the edge, a luminous wash spilling a short way in, and a soft halo past it,
// with the cover's colours flowing slowly round the frame. Two layers of fine sparkle dust drift
// along just inside the rim and twinkle. The glow breathes with the music's loudness; every kick
// swells the rim and wash, flares the dust and sends a bright surge racing both ways round the
// frame from a spot on the edge. Original shader, written for Nightglow.
//
// Cost: only the edge strips are rasterized (a ring of 4 quads, or 1 strip for top/bottom),
// the canvas runs at full resolution (no upscale blur), and one 60x1 palette texture is re-uploaded only
// when the palette changes.

import { program } from "../gfx";
import { moonGate, withMoonwhite } from "../kit/moonwhite";
import { PALETTE_SLOTS, type LightOptions, type LightRenderState, type LightRenderer, type LightStyle } from "../kit/types";

export const GLOW_VS = `#version 300 es
in vec2 a_px;
uniform vec2 u_res;
out vec2 v_px;
void main() {
  v_px = a_px;
  vec2 ndc = a_px / u_res * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 v_px;
out vec4 outColor;

uniform vec2 u_res;       // canvas px, origin top-left
uniform vec4 u_edges;     // top, right, bottom, left (0/1)
uniform float u_corner;   // > 0: corners only, arm length in px
uniform float u_taper;    // 1: single-edge modes fade a little toward the ends
uniform float u_linear;   // 1: palette runs left->right (top/bottom), 0: around the frame
uniform float u_core;     // core width px
uniform float u_inner;    // inner glow falloff px (the short bright skirt of the rim)
uniform float u_innerAmt;
uniform float u_halo;     // outer halo falloff px (glow fades it in)
uniform float u_haloAmt;
uniform float u_gain;     // brightness x breathing x master fade (kick is applied per layer)
uniform float u_pulse;
uniform float u_flow;
uniform float u_drift;
uniform sampler2D u_pal;  // PALETTE_SLOTS x 1, linear RGB, REPEAT
uniform float u_time;     // seconds
uniform float u_spark;    // sparkle amount (0 = off)
uniform float u_sparkR;   // sparkle dot radius px
uniform float u_sparkBand;// how far in from the edge sparkles sit, px
uniform float u_sparkDrift;// px the dust has drifted along the edge
uniform vec4 u_surge;     // last two kicks: age s, spot (palette coord 0..1), age s, spot

float lumaS(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// Push a color away from (k > 1) or toward (k < 1) its own gray. Keeps the album hue rich
// where the halo gets thin, instead of fading into a muddy brown.
vec3 sat(vec3 c, float k) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(l), c, k), 0.0);
}
// Dark cover colours are raised to a visible brightness (same hue); bright ones stay as they are.
vec3 lift(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return min(c * clamp(0.32 / max(l, 1e-4), 1.0, 4.0), vec3(1.0));
}

float hash11(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float hash21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// Spark cell hash in integer math (pcg): every GPU and shader compiler gives the same sparks.
// The sin hash above scrambles differently per compiler at the large cell numbers of an edge.
uint pcgh(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float hashc(float c, float salt) { return float(pcgh(uint(int(c)) + pcgh(uint(int(salt)))) >> 8u) * (1.0 / 16777216.0); }
// Value noise that repeats every \`period\` units, so it stays seamless where the
// around-the-frame coordinate wraps from 1 back to 0.
float vnoise(float x, float period) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash11(mod(i, period)), hash11(mod(i + 1.0, period)), f);
}

// x = core, y = inner glow, z = halo, for a distance d in from the lit rim.
vec3 rimLight(float d) {
  return vec3(exp(-(d * d) / (u_core * u_core)), exp(-d / u_inner), exp(-d / u_halo));
}
// One straight edge (top / bottom modes): taper a little toward the ends.
vec3 edgeLight(float d, float a, float len) {
  vec3 e = rimLight(d);
  float fromEnd = min(a, len - a);
  if (u_taper > 0.5) e *= mix(0.55, 1.0, smoothstep(0.0, len * 0.2, fromEnd));
  return e;
}
// Screen blend of the two nearest edges' light: a layer meets itself in a square corner and
// fills it, instead of creasing along the diagonal (max) or doubling up (sum).
float scr(vec2 w) { return w.x + w.y - w.x * w.y; }

// Fine sparkle dust in a band just inside one edge: two layers of dots drifting slowly along the
// edge in opposite directions (the far layer smaller and dimmer), most of them hugging the rim.
// Each dot twinkles on its own clock: a sharp glint over a faint steady glimmer.
float sparkEdge(float d, float a, float len, float seed) {
  if (d > u_sparkBand * 1.3) return 0.0;
  float s = 0.0;
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float cell = max(u_sparkBand * (0.38 + 0.17 * fl), 5.0);
    float ad = a + u_sparkDrift * (fl > 0.5 ? -0.6 : 1.0);
    float c0 = floor(ad / cell);
    float sd = seed + fl * 101.0;
    float rr = u_sparkR * (1.0 - 0.3 * fl);
    for (int k = -1; k <= 1; k++) {
      float c = c0 + float(k);
      float h1 = hashc(c, sd);
      if (h1 > 0.62) continue;
      float h2 = hashc(c, sd + 11.0);
      float h3 = hashc(c, sd + 23.0);
      float h4 = hashc(c, sd + 37.0);
      float a0 = (c + 0.1 + 0.8 * h2) * cell;
      float d0 = u_core * 1.8 + pow(h3, 1.8) * u_sparkBand;
      float tw = 0.5 + 0.5 * sin(u_time * (0.7 + 2.2 * h4) + h1 * 61.0);
      tw = 0.18 + 0.82 * tw * tw * tw;
      vec2 q = vec2(ad - a0, d - d0);
      s += exp(-dot(q, q) / (rr * rr)) * tw * (1.0 - 0.6 * h3) * (1.0 - 0.35 * fl);
    }
  }
  float fromEnd = min(a, len - a);
  if (u_corner > 0.0) s *= exp(-fromEnd / u_corner);
  if (u_taper > 0.5) s *= smoothstep(0.0, len * 0.15, fromEnd);
  return s;
}

// The kick surge at palette coordinate s: a bright bump racing both ways from each kick's spot.
float surgeAt(float s) {
  float v = 0.0;
  for (int i = 0; i < 2; i++) {
    float age = i == 0 ? u_surge.x : u_surge.z;
    float spot = i == 0 ? u_surge.y : u_surge.w;
    if (age > 1.6) continue;
    float x = u_linear > 0.5 ? abs(s - spot) : abs(fract(s - spot + 0.5) - 0.5);
    float w = 0.025 + 0.05 * age;
    float q = (x - age * 0.38) / w;
    v += exp(-q * q) * exp(-age * 2.0) * smoothstep(0.0, 0.04, age);
  }
  return min(v, 1.2);
}

void main() {
  vec2 p = v_px;
  vec2 r = u_res;

  vec3 e = vec3(0.0);
  float ring = u_edges.y > 0.5 ? 1.0 : 0.0;
  vec2 dd = vec2(min(p.x, r.x - p.x), min(p.y, r.y - p.y)); // in from the nearest side / top-bottom edge
  float rd = min(dd.x, dd.y);
  if (ring > 0.5) {
    // One rim round the whole frame, square into the screen's own corners (the lit rim used to be
    // a rounded rect inset from the screen, which left each corner dark outside the bend with a
    // hard cut where the wash met it). Every layer screen-blends the two nearest edges, so the
    // crisp line meets in a clean right angle and the wash and halo fill the corner.
    vec2 wc = exp(-(dd * dd) / (u_core * u_core));
    e = vec3(scr(wc), scr(exp(-dd / u_inner)), scr(exp(-dd / u_halo)));
    if (u_corner > 0.0) e *= exp(-max(dd.x, dd.y) / u_corner);
  } else {
    e += u_edges.x * edgeLight(p.y, p.x, r.x);
    e += u_edges.z * edgeLight(r.y - p.y, p.x, r.x);
  }

  float sp = 0.0;
  if (u_spark > 0.0) {
    sp += u_edges.x * sparkEdge(p.y, p.x, r.x, 1.0);
    sp += u_edges.y * sparkEdge(r.x - p.x, p.y, r.y, 2.0);
    sp += u_edges.z * sparkEdge(r.y - p.y, p.x, r.x, 3.0);
    sp += u_edges.w * sparkEdge(p.x, p.y, r.y, 4.0);
    sp *= u_spark * (0.55 + 1.3 * u_pulse);
    if (ring > 0.5) sp *= smoothstep(u_core, u_core * 2.5, rd);
  }

  // Palette coordinate: smooth all the way round (no seams at the corners).
  float s;
  if (u_linear > 0.5) {
    s = p.x / r.x * 0.8;
  } else {
    vec2 c = (p - 0.5 * r) / r;
    s = atan(c.y, c.x) * 0.15915494 + 0.5;
  }

  // Slow bright patches drifting along the frame, so a held note still feels alive.
  float sh = vnoise(s * 7.0 + u_drift, 7.0) * 0.62 + vnoise(s * 19.0 - u_drift * 1.6, 19.0) * 0.38;
  // 0.75..1.25 (was 0.62..1.38: one patch could be 2.2x another = a lone blob on one side).
  float shimmer = 0.75 + 0.5 * sh;

  // Kicks make the colors richer, not whiter: whitening in linear light washed every album
  // palette into the same cream.
  vec3 edgeCol = sat(lift(texture(u_pal, vec2(s + u_flow, 0.5)).rgb), 1.4 + 0.3 * u_pulse);
  vec3 haloCol = sat(lift(texture(u_pal, vec2(s + u_flow + 0.085, 0.5)).rgb), 1.45 + 0.2 * u_pulse);
  float sg = surgeAt(s);

  // A thin crisp hot rim with a short bright skirt; the kick mostly swells the skirt and the
  // halo, the core only brightens a little so it never saturates into a flat painted stripe.
  float core = e.x * 0.85 * (1.0 + 1.6 * u_pulse + 0.6 * sg);
  float inner = e.y * u_innerAmt * 0.7 * (1.0 + 3.2 * u_pulse + 1.3 * sg);
  float halo = e.z * u_haloAmt * 0.7 * (1.0 + 2.4 * u_pulse + 1.0 * sg);
  sp *= 1.0 + 1.5 * sg;
  float I = (core + inner + halo) * u_gain * shimmer;
  float sa = clamp(sp * u_gain, 0.0, 1.0);
  if (I < 0.0015 && sa < 0.004) { outColor = vec4(0.0); return; }

  vec3 light = (edgeCol * (core + inner) + haloCol * halo) / max(core + inner + halo, 1e-5);
  // A hot, moonwhite centre in the line (more on a kick); the skirt keeps the album colour.
  // MOONB (moonwhite.ts): the old faint MOONWHITE on a silver palette, LIGHT_MOONWHITE on a colored one.
  float coreFrac = core / max(core + inner + halo, 1e-5);
  float mwRaw = coreFrac * e.x * (0.22 + 0.1 * u_pulse + 0.15 * sg);
  float mw = clamp(mwRaw, 0.0, 0.3);
  vec3 lightOld = mix(light, MOONWHITE, mw);
  // Colored covers: the rim (~0.13 at rest, so it never reached the old cap) runs 2x into
  // moonwhite, and its 0.3 cap lifts to MOON_MIX. Silver palette: exactly the old mw.
  light = mix(light, MOONB, moonK(clamp(mwRaw * mix(1.0, 2.0, u_moon), 0.0, 0.3)));
  // Colored covers: the crisp core is ~1 px on a 1280 px view, too thin to read. The moonwhite
  // line runs MOON_BAND x the core's width (e.x^(1/B^2) = the same gaussian, B x wider) and fades
  // into the album-colored skirt; a kick widens it a touch. Silver palette: band = 0, old path.
  const float MOON_BAND = 2.6;
  float band = u_moon * pow(clamp(e.x, 0.0, 1.0), 1.0 / (MOON_BAND * MOON_BAND));
  light = moonMix(light, band * clamp(0.78 + 0.12 * u_pulse + 0.1 * sg, 0.0, 0.9));

  // Soft knee: same as 1 - exp(-x) for the faint halo, but approaches 1 slowly, so even a
  // big kick leaves a visible gradient inside the core.
  float x = I * 1.0;
  float a = 1.0 - 1.0 / (1.0 + x + 0.5 * x * x);
  a = clamp(a + (hash21(p) - 0.5) / 255.0, 0.0, 1.0); // dither: no banding in the soft falloff
  vec3 srgb = pow(clamp(light, 0.0, 1.0), vec3(1.0 / 2.2));
  // Brightness-matched moonwhite: a tinted core is darker than a white one at the same alpha, so
  // the coverage makes up the old core's display luma (ratio exactly 1 on a silver palette).
  // Inside the moon band the match is left to moonMix (it keeps MOON_KEEP of the old luma in the
  // color): cutting alpha there let the red desktop show through and drowned the line again.
  float am = (lumaS(pow(clamp(lightOld, 0.0, 1.0), vec3(1.0 / 2.2))) + 1e-4) / (lumaS(srgb) + 1e-4);
  a = min(1.0, a * (band > 0.0 ? pow(am, 1.0 - band) : am));
  vec4 base = vec4(srgb * a, a); // premultiplied
  vec3 sparkCol = pow(clamp(mix(edgeCol, HOTN, 0.4), 0.0, 1.0), vec3(1.0 / 2.2));
  vec3 sparkOld = pow(clamp(mix(edgeCol, vec3(1.0), 0.4), 0.0, 1.0), vec3(1.0 / 2.2));
  sa = min(1.0, sa * (lumaS(sparkOld) + 1e-4) / (lumaS(sparkCol) + 1e-4)); // same brightness-match
  outColor = vec4(base.rgb * (1.0 - sa) + sparkCol * sa, a + sa * (1.0 - a));
}`;

/** Max pulse the engine produces; sizes the strips so a kick never clips. */
const PULSE_MAX = 1.3;

/** The full fragment shader (moonwhite block included), for the native port and the diff harness. */
export const GLOW_FS = withMoonwhite(FS);

/** Every uniform of one glow frame. Pure: the WebGL renderer, the native D3D port (core
 *  light/glow.rs) and the frame-diff harness all draw from exactly these numbers. */
export interface GlowUniforms {
  res: [number, number];
  edges: [number, number, number, number];
  corner: number;
  taper: number;
  linear: number;
  core: number;
  inner: number;
  innerAmt: number;
  halo: number;
  haloAmt: number;
  gain: number;
  pulse: number;
  flow: number;
  drift: number;
  time: number;
  moon: number;
  spark: number;
  sparkR: number;
  sparkBand: number;
  sparkDrift: number;
  surge: [number, number, number, number];
  /** Strip depth in px the geometry must cover (before the whole-pixel / half-screen clamp). */
  reach: number;
}

/** What glowUniforms reads from the render state. */
export type GlowFrameIn = Pick<LightRenderState, "timeMs" | "intensity" | "energy" | "low" | "pulse" | "flow" | "drift">;

/** The frame's uniforms. `surge` = [age0 s, spot0, age1 s, spot1] of the last two kicks, `dust` =
 *  how far the sparkle dust has drifted (px), `moon` = moonGate of the palette. */
export function glowUniforms(
  st: GlowFrameIn,
  o: LightOptions,
  width: number,
  height: number,
  surge: [number, number, number, number],
  dust: number,
  moon: number,
): GlowUniforms {
  const t = Math.max(1, o.thicknessPx);
  // A crisp rim (~2 px at 10 px thickness), a luminous wash with a ~9 px e-fold, and a soft
  // halo that glow widens. Past ~3.5 halo lengths it is below one 8-bit step.
  const coreBase = Math.max(t * 0.2, 1.3 * o.pxPerCss);
  // Tuned so the light reaches ~2% of the screen height: a tight wash and a small halo.
  const innerBase = t * 0.7 + 0.5 * o.pxPerCss;
  const haloBase = t * (0.9 + 1.1 * o.glow) + 1 * o.pxPerCss;
  const sparkBand = Math.max(t * 4, 18 * o.pxPerCss);
  const reach = Math.max(
    innerBase * (1 + 0.45 * PULSE_MAX) * 6 + 2,
    haloBase * (1 + 0.6 * PULSE_MAX) * 3.5,
    coreBase * 1.8 + sparkBand * 1.3 + 4 * o.pxPerCss,
  );
  // Brightness, breathing on energy (plus a very slow idle sway), master fade.
  const bright = 0.2 + 1.6 * Math.pow(o.brightness, 1.15);
  const breathe = 0.46 + 0.42 * st.energy + 0.12 * st.low + 0.05 * Math.sin(st.timeMs * 0.0009);
  const all = o.position === "all" || o.position === "corners";
  return {
    res: [width, height],
    edges: [all || o.position === "top" ? 1 : 0, all ? 1 : 0, all || o.position === "bottom" ? 1 : 0, all ? 1 : 0],
    corner: o.position === "corners" ? Math.max(Math.min(width, height) * 0.11, 30 * o.pxPerCss) : 0,
    taper: all ? 0 : 1,
    linear: all ? 0 : 1,
    core: coreBase * (1 + 0.3 * st.pulse),
    inner: innerBase * (1 + 0.45 * st.pulse),
    innerAmt: 0.7,
    halo: haloBase * (1 + 0.6 * st.pulse),
    haloAmt: 0.05 + 0.14 * Math.pow(o.glow, 1.2),
    gain: bright * breathe * st.intensity, // the shader adds the kick per layer
    pulse: st.pulse,
    flow: st.flow % 1,
    drift: st.drift,
    time: (st.timeMs / 1000) % 10000,
    moon,
    spark: 1.9,
    sparkR: Math.max(1.4, 1.6 * o.pxPerCss),
    sparkBand,
    sparkDrift: dust,
    surge,
    reach,
  };
}

/** The strips (pairs of triangles, px coords) for a position and reach: a pure function of
 *  (size, position, b), b a whole number of px, never past half the screen. */
export function glowStrips(position: string, W: number, H: number, reach: number): { b: number; verts: number[] } {
  const b = Math.min(Math.ceil(reach), Math.floor(Math.min(W, H) / 2));
  const v: number[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    if (x1 <= x0 || y1 <= y0) return;
    v.push(x0, y0, x1, y0, x0, y1, x0, y1, x1, y0, x1, y1);
  };
  if (position === "top") rect(0, 0, W, b);
  else if (position === "bottom") rect(0, H - b, W, H);
  else {
    rect(0, 0, W, b);
    rect(0, H - b, W, H);
    rect(0, b, b, H - b);
    rect(W - b, b, W, H - b);
  }
  return { b, verts: v };
}

function create(gl: WebGL2RenderingContext): LightRenderer {
  const { p: prog, u } = program(gl, GLOW_VS, GLOW_FS); // u: typed from the shader's own declarations
  const uMoon = gl.getUniformLocation(prog, "u_moon"); // declared by withMoonwhite, so not in u's type
  const aPx = gl.getAttribLocation(prog, "a_px");

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.enableVertexAttribArray(aPx);
  gl.vertexAttribPointer(aPx, 2, gl.FLOAT, false, 0, 0);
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
  // What the strips in the buffer were built for (b = their whole-pixel depth).
  let geomW = 0;
  let geomH = 0;
  let geomPos = "";
  let geomB = -1;
  let vertCount = 0;
  // The last two kicks (start ms, spot 0..1) for the surge, and how far the dust has drifted.
  let lastKick = -1;
  const kickT = [-1e9, -1e9];
  const kickS = [0, 0];
  let dust = 0;
  let lastMs = -1;

  // The strips are a pure function of (size, position, b), and b is a whole number of pixels:
  // while the adaptive look eases reach every frame, the buffer is only rebuilt and re-uploaded
  // on the frames where b actually steps, and always matches the current reach exactly.
  const buildGeometry = (position: string, reach: number) => {
    const W = width;
    const H = height;
    const b = Math.min(Math.ceil(reach), Math.floor(Math.min(W, H) / 2));
    if (b === geomB && W === geomW && H === geomH && position === geomPos) return;
    geomW = W;
    geomH = H;
    geomPos = position;
    geomB = b;
    const v = glowStrips(position, W, H, reach).verts;
    vertCount = v.length / 2;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  };

  return {
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      geomB = -1;
    },

    render(st) {
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (st.intensity <= 0.001) return;

      const o = st.opts;
      if (st.kickCount !== lastKick) {
        if (lastKick >= 0 && st.kickCount > lastKick) {
          kickT[1] = kickT[0];
          kickS[1] = kickS[0];
          kickT[0] = st.timeMs;
          kickS[0] = Math.random();
        }
        lastKick = st.kickCount;
      }
      const dtMs = lastMs < 0 ? 0 : Math.min(100, Math.max(0, st.timeMs - lastMs));
      lastMs = st.timeMs;
      dust = (dust + dtMs * 0.001 * (5 + 10 * st.energy) * o.pxPerCss * (0.5 + o.speed)) % 1e5;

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
        moon = moonGate(st.colors, "glow");
      }

      const surge: [number, number, number, number] = [
        Math.min(9, (st.timeMs - kickT[0]) / 1000),
        kickS[0],
        Math.min(9, (st.timeMs - kickT[1]) / 1000),
        kickS[1],
      ];
      const U = glowUniforms(st, o, width, height, surge, dust, moon);
      buildGeometry(o.position, U.reach);
      if (vertCount === 0) return;

      gl.useProgram(prog);
      gl.uniform2f(u.u_res, U.res[0], U.res[1]);
      gl.uniform4f(u.u_edges, U.edges[0], U.edges[1], U.edges[2], U.edges[3]);
      gl.uniform1f(u.u_corner, U.corner);
      gl.uniform1f(u.u_taper, U.taper);
      gl.uniform1f(u.u_linear, U.linear);
      gl.uniform1f(u.u_core, U.core);
      gl.uniform1f(u.u_inner, U.inner);
      gl.uniform1f(u.u_innerAmt, U.innerAmt);
      gl.uniform1f(u.u_halo, U.halo);
      gl.uniform1f(u.u_haloAmt, U.haloAmt);
      gl.uniform1f(u.u_gain, U.gain);
      gl.uniform1f(u.u_pulse, U.pulse);
      gl.uniform1f(u.u_flow, U.flow);
      gl.uniform1f(u.u_drift, U.drift);
      gl.uniform1f(u.u_time, U.time);
      gl.uniform1f(uMoon, U.moon);
      gl.uniform1f(u.u_spark, U.spark);
      gl.uniform1f(u.u_sparkR, U.sparkR);
      gl.uniform1f(u.u_sparkBand, U.sparkBand);
      gl.uniform1f(u.u_sparkDrift, U.sparkDrift);
      gl.uniform4f(u.u_surge, U.surge[0], U.surge[1], U.surge[2], U.surge[3]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(u.u_pal, 0);

      gl.disable(gl.BLEND); // strips never overlap; we write premultiplied pixels directly
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, vertCount);
      gl.bindVertexArray(null);
    },

    dispose() {
      gl.deleteProgram(prog);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteTexture(tex);
    },
  };
}

// Kick envelope trim, fitted on measured renders (rise step share 0.71-0.80, half-decay 166-235 ms):
// the tone curve and the strip sizing stretch its fade, so a quicker decay; the attack is a hair quicker
// so saturated covers still rise crisply.
export const glow: LightStyle = { id: "glow", name: "Album glow", pulse: { attackMs: 19, decayScale: 0.78 }, create };
