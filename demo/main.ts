import { builtinStyles, createGlow, fromAnalyser, syntheticBeat, type ColorInput, type EdgePosition } from "../src/index";
import { startSynth, type Synth } from "./synth";

const BPM = 120;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const glow = createGlow($<HTMLCanvasElement>("light"), { style: "glow" });

// ---- controls ----
const styleSel = $<HTMLSelectElement>("style");
for (const s of builtinStyles) styleSel.add(new Option(s.name, s.id));
styleSel.onchange = () => glow.setStyle(styleSel.value);
$<HTMLSelectElement>("position").onchange = (e) => glow.set({ position: (e.target as HTMLSelectElement).value as EdgePosition });
for (const k of ["thickness", "glow", "brightness", "speed"] as const) {
  const el = $<HTMLInputElement>(k);
  el.oninput = () => glow.set({ [k]: Number(el.value) });
}
$<HTMLInputElement>("lite").onchange = (e) => glow.set({ lite: (e.target as HTMLInputElement).checked });

const PRESETS: Record<string, string[]> = {
  Moonglow: ["#dfe6f2", "#a898ff", "#6fc8ff"],
  Sunset: ["#ff6b3d", "#ff2e88", "#ffc04a"],
  Forest: ["#3ddc84", "#0f9d8a", "#c6ff6b"],
  Ocean: ["#1e90ff", "#00d4c8", "#7a5cff"],
  Mono: ["#ffffff"],
};
const pickers = $<HTMLSpanElement>("pickers");
function showPickers(cols: string[]) {
  pickers.replaceChildren(
    ...cols.map((c, i) => {
      const inp = document.createElement("input");
      inp.type = "color";
      inp.value = c;
      inp.oninput = () => {
        cols[i] = inp.value;
        glow.setColors(cols as ColorInput[], 150);
      };
      return inp;
    }),
  );
}
const presets = $<HTMLDivElement>("presets");
for (const [name, cols] of Object.entries(PRESETS)) {
  const b = document.createElement("button");
  b.title = name;
  b.style.background = `linear-gradient(90deg, ${cols.join(", ")}${cols.length === 1 ? `, ${cols[0]}` : ""})`;
  b.onclick = () => {
    const copy = [...cols];
    glow.setColors(copy);
    showPickers(copy);
  };
  presets.append(b);
}
showPickers([...PRESETS.Moonglow]);
glow.setColors(PRESETS.Moonglow, 0);

const pauseBtn = $<HTMLButtonElement>("pause");
pauseBtn.onclick = () => {
  if (glow.playing) glow.pause();
  else glow.play();
  pauseBtn.textContent = glow.playing ? "Pause" : "Play";
};

// ---- beat sources ----
type Mode = "track" | "silent" | "detected" | "scheduled";
let current: Mode = "silent";
let trackCtx: AudioContext | null = null;
let trackBuf: Promise<AudioBuffer> | null = null;
let trackSrc: AudioBufferSourceNode | null = null;
let synth: Synth | null = null;
let stopAnalyser: (() => void) | null = null;
let silentRaf = 0;

function stopAll() {
  cancelAnimationFrame(silentRaf);
  silentRaf = 0;
  stopAnalyser?.();
  stopAnalyser = null;
  synth?.stop();
  synth = null;
  trackSrc?.stop();
  trackSrc = null;
  glow.setPulse(null);
}

function setMode(mode: Mode) {
  stopAll();
  current = mode;
  for (const m of ["track", "silent", "detected", "scheduled"]) $(`m-${m}`).classList.toggle("on", m === mode);
  if (mode === "track") {
    // The default: a real song, decoded and played in a loop, through the same
    // AnalyserNode -> fromAnalyser -> feed path any audio would take.
    startBtn.hidden = true;
    trackCtx ??= new AudioContext();
    const ctx = trackCtx;
    void ctx.resume();
    trackBuf ??= fetch("./track.mp3")
      .then((r) => r.arrayBuffer())
      .then((b) => ctx.decodeAudioData(b));
    trackBuf.then(
      (buf) => {
        if (current !== "track" || trackSrc) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        an.smoothingTimeConstant = 0.2;
        src.connect(ctx.destination);
        src.connect(an);
        src.start();
        trackSrc = src;
        stopAnalyser = fromAnalyser(an, (f) => glow.feed(f));
      },
      () => {
        trackBuf = null;
        if (current === "track") setMode("detected");
      },
    );
    return;
  }
  if (mode === "silent") {
    // No audio: a synthetic beat pushed in as analyser-style frames.
    const beat = syntheticBeat(BPM);
    let last = performance.now();
    const tick = (t: number) => {
      glow.feed(beat.step(t - last));
      last = t;
      silentRaf = requestAnimationFrame(tick);
    };
    silentRaf = requestAnimationFrame(tick);
    return;
  }
  if (mode === "detected") {
    // The real path for any audio: synth -> AnalyserNode -> fromAnalyser -> feed.
    synth = startSynth(BPM, () => {});
    const an = synth.ctx.createAnalyser();
    an.fftSize = 1024;
    an.smoothingTimeConstant = 0.2;
    synth.out.connect(an);
    stopAnalyser = fromAnalyser(an, (f) => glow.feed(f));
    return;
  }
  // Scheduled: the synth knows exactly when each kick sounds, so it calls kick() on time.
  const s = startSynth(BPM, (at, strength) => {
    const latency = (s.ctx.outputLatency || s.ctx.baseLatency || 0) * 1000;
    const delay = Math.max(0, (at - s.ctx.currentTime) * 1000 + latency);
    setTimeout(() => glow.kick(strength), delay);
  });
  synth = s;
  const breathe = () => {
    const t = performance.now();
    glow.setEnergy(0.55 + 0.2 * Math.sin(t / 2300), 0.5);
    silentRaf = requestAnimationFrame(breathe);
  };
  silentRaf = requestAnimationFrame(breathe);
}
const startBtn = $<HTMLButtonElement>("start");
startBtn.onclick = () => setMode("track");
$("m-track").onclick = () => setMode("track");
$("m-silent").onclick = () => setMode("silent");
$("m-detected").onclick = () => setMode("detected");
$("m-scheduled").onclick = () => setMode("scheduled");
// Browsers only start audio after a click, so the page opens on the silent beat with a play button.
setMode("silent");

// ---- HUD ----
const hud = $<HTMLDivElement>("hud");
setInterval(() => {
  const st = glow.state;
  hud.innerHTML = glow.error
    ? `<span class="err">${glow.error}</span>`
    : `${glow.fps.toFixed(0)} fps &middot; ${glow.styleId} &middot; pulse ${st.pulse.toFixed(2)} &middot; kicks ${st.kickCount}`;
}, 300);
