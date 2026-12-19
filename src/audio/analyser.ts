// BeatFrames from any AnalyserNode the host built (a <audio> element, a WebAudio graph, a
// stream it already has). Glow kit never asks for an input device itself. Audio is only read
// for these few numbers, in memory, and never stored.
//
//   energy  RMS loudness of the waveform, square-root scaled to 0..1
//   low     the band below ~150 Hz, 0..1
//   kicks   a running counter: a rise in the low band clearly above its recent average
//           (adaptive threshold, ~250 ms refractory) counts one kick

import { clamp01, type BeatFrame } from "../envelope";

export interface AnalyserOptions {
  /** Frames per second to analyse at. Default 60. */
  rate?: number;
  /** Upper edge of the kick band in Hz. Default 150. */
  lowHz?: number;
  /** Kick sensitivity: lower = more kicks. Default 1.5 (standard deviations above the mean). */
  sensitivity?: number;
}

/** Pure kick detector over a stream of low-band values (one per frame), for hosts with their
 *  own analysis. Returns the kick strength 0..1 when this frame is a kick, else 0. */
export function kickDetector(sensitivity = 1.5, refractoryMs = 250, historyFrames = 43) {
  const hist: number[] = [];
  let prev = 0;
  let lastKickAt = -Infinity;
  return (low: number, nowMs: number): number => {
    const flux = Math.max(0, low - prev);
    prev = low;
    let mean = 0;
    for (const v of hist) mean += v;
    mean = hist.length ? mean / hist.length : 0;
    let sd = 0;
    for (const v of hist) sd += (v - mean) * (v - mean);
    sd = hist.length ? Math.sqrt(sd / hist.length) : 0;
    hist.push(flux);
    if (hist.length > historyFrames) hist.shift();
    const thr = mean + sensitivity * sd + 0.02;
    if (hist.length < 8 || flux <= thr || nowMs - lastKickAt < refractoryMs) return 0;
    lastKickAt = nowMs;
    return clamp01(0.3 + (flux - thr) / (thr + 0.05));
  };
}

/** Reads `node` at `rate` Hz and calls `onFrame` with a BeatFrame. Returns a stop function. */
export function fromAnalyser(node: AnalyserNode, onFrame: (f: BeatFrame) => void, opts: AnalyserOptions = {}): () => void {
  const wave = new Float32Array(node.fftSize);
  const freq = new Uint8Array(node.frequencyBinCount);
  const binHz = node.context.sampleRate / node.fftSize;
  const lowBins = Math.max(1, Math.min(freq.length, Math.round((opts.lowHz ?? 150) / binHz)));
  const detect = kickDetector(opts.sensitivity ?? 1.5);
  let kicks = 0;
  let strength = 0;
  const tick = () => {
    node.getFloatTimeDomainData(wave);
    node.getByteFrequencyData(freq);
    let sum = 0;
    for (let i = 0; i < wave.length; i++) sum += wave[i] * wave[i];
    const rms = Math.sqrt(sum / wave.length);
    let low = 0;
    for (let i = 0; i < lowBins; i++) low += freq[i];
    low = low / lowBins / 255;
    const k = detect(low, typeof performance !== "undefined" ? performance.now() : Date.now());
    if (k > 0) {
      kicks++;
      strength = k;
    }
    onFrame({ energy: clamp01(Math.sqrt(rms) * 1.4), low: clamp01(low), kicks, kickStrength: strength });
  };
  const id = setInterval(tick, 1000 / Math.max(1, opts.rate ?? 60));
  return () => clearInterval(id);
}
