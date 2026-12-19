# Changelog

## 0.1.0

First release.

- `createGlow(canvas, options)`: context, frame loop, fade in / out, palette cross-fade, resize and resting in one call.
- 12 built-in styles (`builtinStyles`, or one at a time from `glowkit/styles/<id>`).
- `defineStyle` (HDR pipeline with bloom and trails) and `defineSimpleStyle` for custom styles.
- `Envelope`, `buildTable` and the `LightStyle` / `LightRenderer` contract for hosts with their own loop.
- `fromAnalyser` (any `AnalyserNode`) and `syntheticBeat` (no audio at all).
- Mic-free demo page with a synthesized drum machine.
