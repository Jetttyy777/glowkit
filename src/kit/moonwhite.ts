// The white point ("moonlight on chrome"): hot light bleeds to
// moonwhite, a cool violet sheen, never to pure #FFFFFF. Every place a light turns hot (kit2's
// tone map and its styles' white highlights, kit v1's, glow's rim and sparkle) reads the constants
// here, so the look is one knob: LIGHT_MOONWHITE.
//
// Grey / black / white covers ("grey lead = silver") keep today's plain silver exactly: the
// shaders get `u_moon` = moonGate(palette), 0 on a silver palette, and there every hot path is
// the old one (pure white highlights, the faint MOONWHITE bleed). Colored covers (and the no-cover
// fallback, which carries a Moonglow stop) get u_moon = 1 and the stronger LIGHT_MOONWHITE.

/** The UI's moonwhite token (--ng-moonwhite). Also the lights' faint tone-map bleed on silver
 *  palettes, where it was before the v5 strength pass: those must stay exactly as they were. */
export const MOONWHITE = "#F4F0FF";

/** THE knob: the hot white of every light on a colored cover. A stronger cut of MOONWHITE toward
 *  Moonglow (#A796FF), so the cool lavender core reads next to the old one. The shaders use it
 *  brightness-matched (same luma as the white it replaces), so only the tint moves.
 *  Revert to the old look: "#FFFFFF" (white highlights) with the bleed then back at MOONWHITE. */
export const LIGHT_MOONWHITE = "#D6C8FF";

/** Knob 2: how far the hottest cores mix to moonwhite on a colored cover. Silver palettes keep the
 *  old 0.3 cap. moonK() lifts every core mix k along 1 - (1 - k)^P with P picked so the old 0.3 lands
 *  here: proportional near 0 (a faint skirt stays the cover color), never all the way to 1. */
export const MOON_MIX = 0.6;
const MOON_P = Math.log(1 - MOON_MIX) / Math.log(1 - 0.3);

/** Knob 3, what makes it read at normal size: on a colored cover the hottest light itself turns
 *  moonwhite (moonTone), not only the 1-2 px cores. [peak where it starts, peak where it is full]
 *  in tone-mapped HDR (the brightest channel; alpha = 1 - e^-peak, so ~0.6 -> ~0.9 opacity), and
 *  the full mix. The light's own bloom round a hot core carries it a few px wide, so the rim, lens
 *  or seam shows as a lavender-white line next to the cover color; the skirt keeps the cover color. */
export const MOON_TONE: [number, number, number] = [0.9, 2.4, 0.75];
/** How much of the brightness a moonwhite pixel gains back toward the old (cover colored) one:
 *  1 = exact old luma (a dull grey-violet next to red, the v1 look nobody could see), 0 = the full
 *  lavender-white. In between: the line reads white but the band's mean luma stays within +-3%. */
export const MOON_KEEP = 0.5;

/** Mean OKLCH chroma of the palette table at which u_moon ramps 0 -> 1. A silver table (a grey cover's
 *  silver cast keeps it under ~0.015) sits fully below; a colored one (>= ~0.09 on real covers)
 *  and the no-cover fallback (~0.05) fully above. */
const GATE_C: [number, number] = [0.02, 0.04];

const lin = (hex: string) => [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2));
const lumaOf = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const vec3 = (c: number[]) => `vec3(${c.map((v) => v.toFixed(4)).join(", ")})`;

/** `hex` in the lights' linear RGB (they encode with pow 2.2), as a GLSL vec3 literal. */
export function glslLinear(hex: string): string {
  return vec3(lin(hex));
}

/** MOONWHITE for the shaders. */
export const MOONWHITE_GLSL = glslLinear(MOONWHITE);

const HOT = lin(LIGHT_MOONWHITE);
/** LIGHT_MOONWHITE at luma 1: drop-in for an HDR `vec3(1.0)` (same energy, bloom and halo). */
export const MOON_HOT_GLSL = vec3(HOT.map((v) => v / lumaOf(HOT)));
/** LIGHT_MOONWHITE at peak 1: for colors that are clamped to 0..1 (tone-map target, kit v1, glow). */
export const MOON_HOTN_GLSL = vec3(HOT.map((v) => v / Math.max(...HOT)));

/** GLSL for a fragment shader: the constants, `uniform float u_moon` and the two hot whites.
 *  HOT    the HDR highlight white (luma 1); on a silver palette exactly vec3(1.0)
 *  HOTN   the same at peak 1 (for 0..1 colors); on a silver palette exactly vec3(1.0)
 *  MOONB  the tone map's bleed target; on a silver palette exactly MOONWHITE
 *  moonK(k) a core's moonwhite mix amount, lifted by MOON_MIX; on a silver palette exactly k
 *  hotCore(c, k) an HDR core: mix(c, HOT, moonK(k)) at the old core's luma; silver: mix(c, 1, k)
 *  moonTone(c, peak) / moonMix(c, m) a 0..1 color pushed to moonwhite by heat (MOON_TONE) or by
 *    m, MOON_KEEP of the old luma kept; on a silver palette exactly c */
export const MOON_GLSL = `uniform float u_moon;     // 0 = silver palette (old whites), 1 = colored (moonwhite)
const vec3 MOONWHITE = ${MOONWHITE_GLSL};
const vec3 MOON_HOT = ${MOON_HOT_GLSL};
const vec3 MOON_HOTN = ${MOON_HOTN_GLSL};
#define HOT mix(vec3(1.0), MOON_HOT, u_moon)
#define HOTN mix(vec3(1.0), MOON_HOTN, u_moon)
#define MOONB mix(MOONWHITE, MOON_HOTN, u_moon)
#define moonK(k) mix((k), 1.0 - pow(max(1.0 - (k), 0.0), ${MOON_P.toFixed(4)}), u_moon)
// An HDR hot core: c mixed toward HOT by moonK(k), at the old white core's linear luma, so a
// stronger moonwhite tints the core without brightening it. Silver palette: exactly mix(c, 1, k).
vec3 hotCore(vec3 c, float k) {
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  vec3 n = mix(c, HOT, moonK(k));
  return n * ((dot(mix(c, vec3(1.0), k), W) + 1e-6) / (dot(n, W) + 1e-6));
}
// Colored cover: a 0..1 color c of light this hot (peak = its brightest HDR channel) mixed toward
// moonwhite (MOON_TONE), giving back MOON_KEEP of the old luma. Silver palette: exactly c.
const vec3 MOON_LW = vec3(0.2126, 0.7152, 0.0722);
float moonAmt(float peak) {
  return u_moon * ${MOON_TONE[2].toFixed(4)} * smoothstep(${MOON_TONE[0].toFixed(4)}, ${MOON_TONE[1].toFixed(4)}, peak);
}
vec3 moonMix(vec3 c, float m) {
  if (m <= 0.0) return c;
  vec3 n = mix(c, MOON_HOTN, m);
  float f = pow((dot(c, MOON_LW) + 1e-6) / (dot(n, MOON_LW) + 1e-6), ${MOON_KEEP.toFixed(4)});
  return n * min(f, 1.0 / max(max(n.r, max(n.g, n.b)), 1e-6));
}
vec3 moonTone(vec3 c, float peak) { return moonMix(c, moonAmt(peak)); }
`;

/** `fs` with MOON_GLSL declared after its float precision line. Keeps the literal type, so
 *  program() still types the shader's uniforms (u_moon is set by name, see moonGate). */
export const withMoonwhite = <F extends string>(fs: F): F => {
  const out = fs.replace("precision highp float;\n", `precision highp float;\n${MOON_GLSL}`);
  if (out === fs) throw new Error("withMoonwhite: no precision line");
  return out as F;
};

function okChromaLinear(r: number, g: number, b: number): number {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return Math.hypot(a, bb);
}

/** Lights that keep their old look on colored covers too (u_moon always 0, so every hot path is
 *  the old one): these read better plain; ember, marquee and hearts keep moonwhite.
 *  Remove an id here to give that light moonwhite again. */
export const MOON_OFF: ReadonlySet<string> = new Set(["bars", "beams", "bezel", "fire", "glow", "scope", "stardust"]);

/** u_moon for a palette table (linear RGB triples): 0 on a silver (grey / black / white cover)
 *  palette, 1 on a colored one, smooth in between; always 0 for a light in MOON_OFF. Call it when
 *  the colors change. */
export function moonGate(colors: Float32Array, id?: string): number {
  if (id !== undefined && MOON_OFF.has(id)) return 0;
  const n = Math.floor(colors.length / 3);
  if (!n) return 1;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += okChromaLinear(Math.max(0, colors[i * 3]), Math.max(0, colors[i * 3 + 1]), Math.max(0, colors[i * 3 + 2]));
  const t = Math.min(1, Math.max(0, (sum / n - GATE_C[0]) / (GATE_C[1] - GATE_C[0])));
  return t * t * (3 - 2 * t);
}
