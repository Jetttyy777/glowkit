// Glow kit: beat-synced WebGL2 edge lights.
//
//   createGlow(canvas, opts)   the easy path: context, loop, fades, palette, resize, resting
//   Envelope / buildTable      the low level, for hosts that run their own frame loop
//   LightStyle / LightRenderer the style contract every built-in style implements
//   builtinStyles / findStyle  the 22 styles; defineStyle / defineSimpleStyle for your own

export { createGlow, type Glow, type GlowOptions } from "./glow";
export {
  Envelope,
  PulseEnvelope,
  DEFAULT_PULSE,
  IDLE_ENERGY,
  PULSE_MAX,
  STALE_MS,
  type BeatFrame,
  type PulseTune,
} from "./envelope";
export { buildTable, parseColor, tableOf, crossfade, DEFAULT_COLORS, type ColorInput, type Rgb } from "./palette";
export {
  PALETTE_SLOTS,
  type EdgePosition,
  type LightOptions,
  type LightRenderState,
  type LightRenderer,
  type LightStyle,
} from "./kit/types";
export { Loop, type LoopHooks, type LoopEnv } from "./loop";
export { builtinStyles, defaultStyle, findStyle } from "./styles/index";
export { kit2Style as defineStyle, th, KIT2_DIM, type Kit2Spec, type Kit2Ctx } from "./kit/kit2";
export { kitStyle as defineSimpleStyle, sz, type KitSpec, type KitCtx } from "./kit/kit1";
export { program, compileProgram, uniformNames, setStrict, type Program } from "./gfx";
export { fromAnalyser, kickDetector, syntheticBeat, type AnalyserOptions, type SyntheticBeat } from "./audio/index";
