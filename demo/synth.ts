// A tiny WebAudio drum machine: kick, hi-hat and a bass line at a fixed tempo, all synthesized,
// so the demo needs no audio file and no input device. A lookahead scheduler queues notes a
// little ahead of time and reports each kick (with its audio time) to the page.

export interface Synth {
  readonly ctx: AudioContext;
  /** The mixed output, tapped by the demo's analyser. */
  readonly out: AudioNode;
  stop(): void;
}

export function startSynth(bpm: number, onKick: (audioTime: number, strength: number) => void): Synth {
  const ctx = new AudioContext();
  const out = ctx.createGain();
  out.gain.value = 0.5;
  out.connect(ctx.destination);

  const noise = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const kick = (t: number, accent: boolean) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(accent ? 1 : 0.8, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.4);
  };
  const hat = (t: number, level: number) => {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    s.connect(hp).connect(g).connect(out);
    s.start(t);
    s.stop(t + 0.06);
  };
  const bass = (t: number, hz: number, len: number) => {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = hz;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(lp).connect(g).connect(out);
    o.start(t);
    o.stop(t + len + 0.02);
  };

  const step = 60 / bpm / 2; // eighth notes
  const line = [55, 55, 65.41, 55, 73.42, 55, 65.41, 49]; // A1 A1 C2 A1 D2 A1 C2 G1
  let n = 0;
  let next = ctx.currentTime + 0.1;
  const timer = setInterval(() => {
    while (next < ctx.currentTime + 0.12) {
      const inBar = n % 8;
      if (inBar % 2 === 0) {
        const accent = inBar === 0;
        kick(next, accent);
        onKick(next, accent ? 1 : 0.7);
      }
      hat(next, inBar % 2 === 1 ? 0.25 : 0.1);
      if (inBar % 2 === 1) bass(next, line[(n >> 1) % line.length], step * 0.9);
      n++;
      next += step;
    }
  }, 25);

  return {
    ctx,
    out,
    stop() {
      clearInterval(timer);
      void ctx.close();
    },
  };
}
