// Shared interface for every edge-light style. A style is a plain object (`LightStyle`) that
// makes a renderer for a WebGL2 context; every style gets the same state each frame.

import type { PulseTune } from "../envelope";

/** Palette slots: 60 divides evenly by 1..5, so every source color lands on an exact slot. */
export const PALETTE_SLOTS = 60;

/** Which edges light up. */
export type EdgePosition = "all" | "corners" | "top" | "bottom";

export interface LightOptions {
  position: EdgePosition;
  /** Edge thickness in canvas px (CSS px x devicePixelRatio x render scale). */
  thicknessPx: number;
  /** 0..1 each. */
  glow: number;
  brightness: number;
  speed: number;
  /** Canvas px per CSS px (devicePixelRatio x render scale), for styles that size things in CSS px. */
  pxPerCss: number;
  /** Lighter mode (battery / weak GPU): the host caps at 30 fps; the style drops its heavy
   *  extras (extra passes, particles, wide blurs) and stays cheap. */
  lite: boolean;
}

/** Everything a style needs for one frame. Read-only for the style; the host owns it. */
export interface LightRenderState {
  /** Monotonic ms (performance.now). */
  timeMs: number;
  /** Master fade 0..1: fade in on play, ease to 0 on pause. Multiply everything by it. */
  intensity: number;
  /** Smoothed loudness 0..1 (slow attack/release: breathing). */
  energy: number;
  /** Smoothed low band 0..1. */
  low: number;
  /** Kick envelope: jumps on each kick (scaled by kick strength), decays in ~300 ms. 0..~1.25 */
  pulse: number;
  /** Kicks fired since the envelope was made. */
  kickCount: number;
  /** Palette travel along the edges in cycles (speeds up on kicks). Use fract(). */
  flow: number;
  /** Free-running drift phase (scaled by speed), for shimmer/noise. */
  drift: number;
  /** PALETTE_SLOTS x RGB, linear 0..1, already cross-faded between palettes. */
  colors: Float32Array;
  /** Bumps whenever `colors` changed (re-upload only then). */
  colorsVersion: number;
  opts: LightOptions;
}

export interface LightRenderer {
  /** Draw one frame into the current framebuffer (premultiplied alpha, cleared by the style). */
  render(state: LightRenderState, dtMs: number): void;
  /** Canvas size in device px changed. */
  resize(width: number, height: number): void;
  dispose(): void;
}

export interface LightStyle {
  id: string;
  name: string;
  /** Trim of the shared kick envelope (envelope.ts), for a style whose shading bends the pulse
   *  so its rendered rise / half-decay would drift from the shared one. Default: none. */
  pulse?: Partial<PulseTune>;
  /** Throws (with a readable message) if the GPU can't run it. */
  create(gl: WebGL2RenderingContext): LightRenderer;
}
