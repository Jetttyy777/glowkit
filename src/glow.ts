// createGlow: the easy path. One call owns the WebGL2 context, the frame loop, the fade in/out,
// the palette cross-fade and the canvas size; the host only pushes music in (feed / kick /
// setEnergy / setPulse) and flips play / pause. Paused and faded out = no rAF at all.

import { Envelope, PULSE_MAX, clamp01, approach, type BeatFrame } from "./envelope";
import { setStrict } from "./gfx";
import { PALETTE_SLOTS, type EdgePosition, type LightRenderState, type LightRenderer, type LightStyle } from "./kit/types";
import { Loop } from "./loop";
import { DEFAULT_COLORS, crossfade, tableOf, type ColorInput } from "./palette";
import { builtinStyles, findStyle } from "./styles/index";

export interface GlowOptions {
  /** Style id (looked up in `styles`) or a style object. Default "glow". */
  style?: string | LightStyle;
  /** Lookup table for string ids. Default: builtinStyles. */
  styles?: readonly LightStyle[];
  /** Which edges light up. Default "all". */
  position?: EdgePosition;
  /** Edge thickness in CSS px, 2..80. Default 5. */
  thickness?: number;
  /** 0..1. Defaults 0.4, 1, 0.5. */
  glow?: number;
  brightness?: number;
  speed?: number;
  /** Palette stops ("#rrggbb" or sRGB 0..255). Default: silver, moonglow violet, ice blue. */
  colors?: readonly ColorInput[];
  /** Lighter mode: 30 fps, no bloom / trails / heavy extras. Default false. */
  lite?: boolean;
  /** Strict uniform checks (a shader typo throws instead of drawing wrong). Default false. */
  debug?: boolean;
  /** Start fading in right away. Default true. */
  autoplay?: boolean;
  /** Canvas px per CSS px. Default: window.devicePixelRatio. */
  pixelRatio?: number;
}

export interface Glow {
  /** One analyser frame (~60 Hz): loudness, low band and a running kick counter. */
  feed(frame: BeatFrame): void;
  /** A beat you already know, strength 0..1 (default 1). */
  kick(strength?: number): void;
  /** Loudness 0..1 without kicks; `low` defaults to `energy`. */
  setEnergy(energy: number, low?: number): void;
  /** Drive the pulse directly (0..1.25); null hands it back to the kick envelope. */
  setPulse(value: number | null): void;
  /** New palette, cross-faded over `crossfadeMs` (default 800; 0 = snap). */
  setColors(colors: readonly ColorInput[], crossfadeMs?: number): void;
  setStyle(style: string | LightStyle): void;
  set(opts: Partial<GlowOptions>): void;
  /** Fade in (and keep drawing). */
  play(): void;
  /** Fade out, then stop the loop. */
  pause(): void;
  readonly playing: boolean;
  /** The state the style draws from (read-only). */
  readonly state: Readonly<LightRenderState>;
  /** The active style's id. */
  readonly styleId: string;
  /** Why nothing draws (no WebGL2, a style that can't compile on this GPU), else null. */
  readonly error: string | null;
  /** Frames per second while running, 0 at rest. */
  readonly fps: number;
  /** Frees every GL object, the loop and the listeners. The glow is dead afterwards. */
  dispose(): void;
}

const FADE_IN_TAU_MS = 220;
const FADE_OUT_TAU_MS = 230;
const CROSSFADE_MS = 800;
const LITE_FPS = 30;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createGlow(canvas: HTMLCanvasElement, options: GlowOptions = {}): Glow {
  const o: Required<Omit<GlowOptions, "style" | "pixelRatio" | "autoplay">> & Pick<GlowOptions, "pixelRatio"> = {
    styles: options.styles ?? builtinStyles,
    position: options.position ?? "all",
    thickness: options.thickness ?? 5,
    glow: options.glow ?? 0.4,
    brightness: options.brightness ?? 1,
    speed: options.speed ?? 0.5,
    colors: options.colors ?? DEFAULT_COLORS,
    lite: options.lite ?? false,
    debug: options.debug ?? false,
    pixelRatio: options.pixelRatio,
  };
  setStrict(o.debug);

  const env = new Envelope();
  const colors = tableOf(o.colors);
  const fromCols = new Float32Array(PALETTE_SLOTS * 3);
  const toCols = new Float32Array(colors);
  let mixT = 1;
  let mixMs = CROSSFADE_MS;
  let colorsVersion = 1;
  let intensity = 0;
  let style: LightStyle = findStyle("glow", o.styles);
  let renderer: LightRenderer | null = null;
  let error: string | null = null;
  let lost = false;
  let disposed = false;

  const state: LightRenderState = {
    timeMs: 0,
    intensity: 0,
    energy: env.energy,
    low: 0,
    pulse: 0,
    kickCount: 0,
    flow: env.flow,
    drift: env.drift,
    colors,
    colorsVersion,
    opts: { position: o.position, thicknessPx: 5, glow: 0.4, brightness: 1, speed: 0.5, pxPerCss: 1, lite: o.lite },
  };

  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) error = "WebGL2 is not available: the light cannot draw";

  const ppc = () => o.pixelRatio ?? (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);

  function resize() {
    if (!gl) return;
    const r = ppc();
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    if (cw > 0 && ch > 0) {
      const w = Math.max(1, Math.round(cw * r));
      const h = Math.max(1, Math.round(ch * r));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    renderer?.resize(canvas.width, canvas.height);
  }

  function makeRenderer() {
    if (!gl || lost || disposed) return;
    renderer?.dispose();
    renderer = null;
    try {
      renderer = style.create(gl);
      error = null;
      env.setTune(style.pulse);
      resize();
    } catch (e) {
      error = `style "${style.id}" failed: ${errText(e)}`;
    }
  }

  function clearCanvas() {
    if (!gl || lost) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  function frame(t: number, dt: number) {
    const br = clamp01(o.brightness);
    env.setLook(br, o.lite);
    const speed = env.step(t, dt, o.speed);
    intensity = approach(intensity, loop.goal ? 1 : 0, dt, loop.goal ? FADE_IN_TAU_MS : FADE_OUT_TAU_MS);

    if (mixT < 1) {
      mixT = mixMs > 0 ? Math.min(1, mixT + dt / mixMs) : 1;
      crossfade(fromCols, toCols, mixT, colors);
      colorsVersion++;
    }

    const op = state.opts;
    const r = ppc();
    op.position = o.position;
    op.thicknessPx = Math.min(80, Math.max(2, o.thickness)) * r;
    op.glow = clamp01(o.glow);
    op.brightness = br;
    op.speed = speed;
    op.pxPerCss = r;
    op.lite = o.lite;
    state.timeMs = t;
    state.intensity = intensity;
    state.energy = env.energy;
    state.low = env.low;
    state.pulse = env.pulse;
    state.kickCount = env.kickCount;
    state.flow = env.flow;
    state.drift = env.drift;
    state.colorsVersion = colorsVersion;
    if (renderer) {
      try {
        renderer.render(state, dt);
      } catch (e) {
        error = `style "${style.id}" failed while drawing: ${errText(e)}`;
        renderer.dispose();
        renderer = null;
      }
    }
  }

  const loop = new Loop({
    frame,
    settled: () => intensity < 0.004,
    canStart: () => !!gl && !lost && !disposed,
    started() {
      env.restart();
      if (!renderer) makeRenderer();
    },
    stopped() {
      intensity = 0;
      state.intensity = 0;
      env.rest();
      clearCanvas(); // leave a fully transparent last frame behind
    },
  });
  loop.setFrameRate(o.lite ? LITE_FPS : 0);

  // ---- page and canvas plumbing ----
  const onVisibility = () => loop.visibilityChanged();
  const onLost = (e: Event) => {
    e.preventDefault(); // allow a restore
    lost = true;
    renderer = null; // its GL objects died with the context
    loop.stop("context lost");
  };
  const onRestored = () => {
    lost = false;
    makeRenderer();
    if (loop.goal) loop.start();
  };
  let ro: ResizeObserver | null = null;
  const onWindowResize = () => resize();
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => resize());
    ro.observe(canvas);
  } else if (typeof window !== "undefined") {
    window.addEventListener("resize", onWindowResize);
  }

  function setStyle(s: string | LightStyle) {
    const next = typeof s === "string" ? findStyle(s, o.styles) : s;
    if (next === style && (renderer || error)) return;
    style = next;
    makeRenderer();
  }

  function setColors(cols: readonly ColorInput[], ms = CROSSFADE_MS) {
    tableOf(cols, toCols);
    o.colors = cols;
    if (ms <= 0 || !loop.running) {
      colors.set(toCols);
      mixT = 1;
    } else {
      fromCols.set(colors);
      mixMs = ms;
      mixT = 0;
    }
    colorsVersion++;
    state.colorsVersion = colorsVersion;
  }

  function set(p: Partial<GlowOptions>) {
    if (p.styles) o.styles = p.styles;
    if (p.position !== undefined) o.position = p.position;
    if (p.thickness !== undefined) o.thickness = p.thickness;
    if (p.glow !== undefined) o.glow = p.glow;
    if (p.brightness !== undefined) o.brightness = p.brightness;
    if (p.speed !== undefined) o.speed = p.speed;
    if (p.pixelRatio !== undefined) {
      o.pixelRatio = p.pixelRatio;
      resize();
    }
    if (p.debug !== undefined) {
      o.debug = p.debug;
      setStrict(p.debug);
    }
    if (p.lite !== undefined && p.lite !== o.lite) {
      o.lite = p.lite;
      state.opts.lite = p.lite;
      loop.setFrameRate(p.lite ? LITE_FPS : 0);
      if (renderer) makeRenderer(); // kit styles compile a separate lite program
    }
    if (p.colors) setColors(p.colors);
    if (p.style !== undefined) setStyle(p.style);
  }

  // ---- start ----
  style = typeof options.style === "object" ? options.style : findStyle(options.style ?? "glow", o.styles);
  makeRenderer();
  if (options.autoplay ?? true) loop.setGoal(true);

  return {
    feed: (f) => env.consume(f, now()),
    kick: (strength = 1) => env.fire(strength, 1),
    setEnergy: (energy, low) => env.level(energy, low ?? energy, now()),
    setPulse: (v) => {
      env.override = v === null || !Number.isFinite(v) ? null : Math.min(PULSE_MAX, Math.max(0, v));
    },
    setColors,
    setStyle,
    set,
    play: () => {
      if (!disposed) loop.setGoal(true);
    },
    pause: () => loop.setGoal(false),
    get playing() {
      return loop.goal;
    },
    get state() {
      return state;
    },
    get styleId() {
      return style.id;
    },
    get error() {
      return error;
    },
    get fps() {
      return loop.fps;
    },
    dispose() {
      if (disposed) return;
      loop.goal = false;
      loop.stop("dispose");
      disposed = true;
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      ro?.disconnect();
      if (typeof window !== "undefined") window.removeEventListener("resize", onWindowResize);
      renderer?.dispose();
      renderer = null;
    },
  };
}
