# glow kit

![glow kit demo: glow, fire, marquee, bezel, fireworks and stardust on a beat](docs/demo.gif)

[![glow kit showcase: all 12 styles cut to a track](docs/showcase.jpg)](https://jetttyy777.github.io/glowkit/media/showcase.mp4)

[▶ watch the full showcase (with sound)](https://jetttyy777.github.io/glowkit/media/showcase.mp4) · [try the live demo](https://jetttyy777.github.io/glowkit/)

beat-synced edge lights for the web. glow kit draws a light around the edges of a canvas (the
whole frame, the corners, the top or the bottom) that breathes with how loud the music is and hits
on every kick. 12 styles, from a soft album glow to fire, fireworks, a chrome bezel and an LED
meter, all original WebGL2 shaders with an HDR pipeline, bloom and trails.

you push the music in. glow kit never opens a mic or any input device: feed it frames from an
`AnalyserNode` you already have, call `kick()` on beats you already know, or drive the pulse
yourself.

run the demo page locally with `npm run demo`. it has a built-in drum machine, so no audio file
and no mic needed.

## install

```sh
npm install glowkit
```

ESM only, TypeScript types included. no runtime dependencies, no framework. needs WebGL2, which
every current desktop and mobile browser has.

## quick start

```ts
import { createGlow, fromAnalyser } from "glowkit";

const canvas = document.querySelector("canvas")!; // size it with CSS, e.g. position: fixed; inset: 0
const glow = createGlow(canvas, { style: "fire", colors: ["#ff6b3d", "#ff2e88", "#ffc04a"] });

// any audio you already play, through an AnalyserNode
const audio = document.querySelector("audio")!;
const ctx = new AudioContext();
const src = ctx.createMediaElementSource(audio);
const analyser = ctx.createAnalyser();
src.connect(analyser).connect(ctx.destination);
const stop = fromAnalyser(analyser, (frame) => glow.feed(frame));

// or beats you know about (a sequencer, a game, a MIDI clock)
glow.kick(1);

glow.setStyle("marquee");
glow.setColors(["#1e90ff", "#00d4c8"]); // cross-fades over 800 ms
glow.pause();                            // fades out, then no frames at all
```

no audio at all? `syntheticBeat()` gives you a steady 120 BPM pattern:

```ts
import { createGlow, syntheticBeat } from "glowkit";

const glow = createGlow(canvas);
const beat = syntheticBeat(120);
let last = performance.now();
requestAnimationFrame(function tick(t) {
  glow.feed(beat.step(t - last));
  last = t;
  requestAnimationFrame(tick);
});
```

## styles

![all 12 styles](docs/gallery.png)

| id | name | what it does |
| --- | --- | --- |
| `glow` | Album glow (default) | a hot rim, a soft wash and sparkle dust, a surge round the frame on every kick |
| `hearts` | Hearts | little hearts float up off the edge and beat with the kick |
| `snow` | Snow | a frosted edge, soft flakes drifting through it, kicks blow a gust |
| `fire` | Fire | a wall of fine flame, kicks send a surge running along the edge |
| `fireworks` | Fireworks | a burst on every kick, sparks falling back to the edge |
| `ember` | Embers | a smouldering seam, kicks flare one spot and spit sparks |
| `bars` | Bars | a spectrum meter round the frame with falling peak markers |
| `marquee` | Marquee | theatre bulbs running chase patterns on the beat |
| `stardust` | Stardust | a strip of night sky, shooting stars on the kicks |
| `beams` | Beams | stage spotlights sweeping through haze, snapping on the kick |
| `scope` | Scope | a heart-monitor trace with a heartbeat on every kick |
| `bezel` | Bezel | a dark chrome frame with one line of light gliding along it |

all 12 are in `builtinStyles`, in this order. to ship only the ones you use, import them one by one
and pass your own list:

```ts
import { createGlow } from "glowkit";
import { fire } from "glowkit/styles/fire";
import { bezel } from "glowkit/styles/bezel";

const glow = createGlow(canvas, { style: fire, styles: [fire, bezel] });
```

## api

### `createGlow(canvas, options?) => Glow`

owns the WebGL2 context, the frame loop, the fade in/out, the palette cross-fade and the canvas
size (it follows the canvas's CSS size times `devicePixelRatio`). paused and faded out, or with the
page hidden, it requests no frames at all.

| Option | Default | |
| --- | --- | --- |
| `style` | `"glow"` | Style id or style object |
| `styles` | `builtinStyles` | Lookup table for string ids |
| `position` | `"all"` | `"all"`, `"corners"`, `"top"` or `"bottom"` |
| `thickness` | `5` | Edge thickness in CSS px (2 to 80) |
| `glow`, `brightness`, `speed` | `0.4`, `1`, `0.5` | 0 to 1 |
| `colors` | silver, violet, ice blue | `"#rrggbb"` strings or `[r, g, b]` 0 to 255 |
| `lite` | `false` | 30 fps, no bloom or trails: for weak GPUs and battery |
| `debug` | `false` | Strict uniform checks in the shaders |
| `autoplay` | `true` | Start fading in right away |
| `pixelRatio` | `devicePixelRatio` | Canvas px per CSS px |

| `Glow` member | |
| --- | --- |
| `feed(frame)` | One analysis frame: `{ energy, low, kicks, kickStrength }` (`kicks` is a running counter) |
| `kick(strength?)` | A beat you already know, 0 to 1 |
| `setEnergy(energy, low?)` | Loudness without kicks |
| `setPulse(value \| null)` | Drive the kick pulse directly (0 to 1.25); `null` hands it back |
| `setColors(colors, ms?)` | New palette, cross-faded (default 800 ms) |
| `setStyle(style)`, `set(options)` | Change anything live |
| `play()`, `pause()`, `playing` | Fade in, fade out and stop |
| `state`, `styleId`, `fps`, `error` | Read-only state; `error` explains a blank canvas (no WebGL2, a shader that fails on this GPU) |
| `dispose()` | Frees every GL object, the loop and the listeners |

### audio helpers

- `fromAnalyser(node, onFrame, { rate?, lowHz?, sensitivity? }) => stop`: reads any `AnalyserNode`
  at 60 Hz: RMS loudness, the band under 150 Hz, and kicks from an adaptive onset detector.
- `kickDetector()`: the same detector on its own, for your own analysis.
- `syntheticBeat(bpm?)`: `{ step(dtMs) => frame }`, no audio involved.

audio is read in memory for these few numbers and never stored.

### low level: your own loop

if you already run a render loop (or several canvases share one), skip `createGlow` and drive a
style yourself:

```ts
import { Envelope, findStyle, tableOf, PALETTE_SLOTS, type LightRenderState } from "glowkit";

const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true })!;
const renderer = findStyle("fire").create(gl);
const env = new Envelope();
env.setTune(findStyle("fire").pulse);
const state: LightRenderState = {
  timeMs: 0, intensity: 1, energy: 0, low: 0, pulse: 0, kickCount: 0, flow: 0, drift: 0,
  colors: tableOf(["#ff6b3d", "#ffc04a"]), colorsVersion: 1,
  opts: { position: "all", thicknessPx: 10, glow: 0.4, brightness: 1, speed: 0.5, pxPerCss: 2, lite: false },
};
renderer.resize(canvas.width, canvas.height);

function frame(now: number, dt: number) {
  state.opts.speed = env.step(now, dt, 0.5);
  Object.assign(state, { timeMs: now, energy: env.energy, low: env.low, pulse: env.pulse,
    kickCount: env.kickCount, flow: env.flow, drift: env.drift });
  renderer.render(state, dt);
}
```

`state.colors` holds `PALETTE_SLOTS` (60) linear RGB slots; bump `colorsVersion` whenever you change
them. `pulse` runs 0 to about 1.25, `flow` and `drift` are free-running phases.

### custom styles

a style is a plain object `{ id, name, create(gl) => LightRenderer }`; there is no global registry.
two helpers do the heavy lifting:

- `defineStyle(spec)`: the HDR pipeline. you write one GLSL function, `void shade(E e)`, that
  `add()`s light for a pixel at `e.u` (px along the edges) and `e.d` (px in from the edge); the kit
  handles geometry, the palette texture, clocks, the last 8 kicks, bloom, trails, tone mapping and lite
  mode.
- `defineSimpleStyle(spec)`: the same edge space in a single pass, no bloom.

```ts
import { createGlow, builtinStyles, defineStyle, th } from "glowkit";

const pulseLine = defineStyle({
  id: "pulse-line",
  name: "Pulse line",
  reach: (o) => th(o) * 3,
  fs: `
void shade(E e) {
  float w = u_th * (1.0 + 2.0 * u_pulse);
  add(palAt(e.u), exp(-e.d / w) * 1.5);
}`,
});

createGlow(canvas, { style: pulseLine, styles: [...builtinStyles, pulseLine] });
```

see the comments at the top of `src/kit/kit2.ts` for every uniform and helper in scope.

## development

```sh
npm ci
npm run typecheck
npm test
npm run build      # dist/
npm run demo       # the demo page at http://localhost:5173
```

## credits

the shader hash is the public-domain "lowbias32" integer hash by Chris Wellons. the bloom is the
dual-Kawase technique (Marius Bjørge, 2015). everything else is original.

music in the showcase: original, made for this demo.

## license

MIT, see [LICENSE](LICENSE).
