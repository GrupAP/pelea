// audio.js — los MISMOS efectos de audio.py (recetas en data.SOUNDS),
// sintetizados con WebAudio. Sin archivos. Se activa con el primer toque
// (los navegadores bloquean el audio hasta un gesto del usuario).
import { SOUNDS } from "./data.js";

let ctx = null;
let master = null;
const buffers = new Map();
let enabled = true;

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000) * 2 - 1;
}

function oscillator(spec, sr) {
  const n = Math.floor((sr * (spec.ms ?? 120)) / 1000);
  const w = new Float32Array(n);
  const type = spec.type;
  if (type === "sine") for (let i = 0; i < n; i++) w[i] = Math.sin((2 * Math.PI * spec.freq * i) / sr);
  else if (type === "square") for (let i = 0; i < n; i++) w[i] = Math.sign(Math.sin((2 * Math.PI * spec.freq * i) / sr));
  else if (type === "noise") { const r = rng(1234); for (let i = 0; i < n; i++) w[i] = r(); }
  else if (type === "sweep") {
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const f = spec.f0 + ((spec.f1 - spec.f0) * i) / Math.max(1, n - 1);
      ph += (2 * Math.PI * f) / sr;
      w[i] = Math.sin(ph);
    }
  }
  const env = spec.env ?? "decay";
  for (let i = 0; i < n; i++) {
    let e;
    if (env === "decay") e = Math.pow(1 - i / Math.max(1, n - 1), 1.5);
    else if (env === "attack") {
      const a = Math.max(1, Math.floor(n / 3));
      e = i < a ? i / a : 1 - (i - a) / Math.max(1, n - a);
    } else {
      const k = Math.max(1, Math.floor(n / 20));
      e = i < k ? i / k : i >= n - k ? (n - 1 - i) / k : 1;
    }
    w[i] *= e * (spec.vol ?? 0.5);
  }
  return w;
}

function synth(kind) {
  const layers = SOUNDS.RECIPES[kind];
  if (!layers || !ctx) return null;
  const sr = ctx.sampleRate;
  const built = layers.map((s) => [oscillator(s, sr), Math.floor((sr * (s.delay ?? 0)) / 1000)]);
  const total = Math.max(...built.map(([w, off]) => off + w.length));
  const mono = new Float32Array(total);
  for (const [w, off] of built) for (let i = 0; i < w.length; i++) mono[off + i] += w[i];
  let peak = 0;
  for (const v of mono) peak = Math.max(peak, Math.abs(v));
  const k = SOUNDS.MASTER / (peak || 1);
  const buf = ctx.createBuffer(1, total, sr);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < total; i++) ch[i] = mono[i] * k;
  return buf;
}

/** Llamar desde un gesto del usuario (click/tecla/toque). */
export function unlock() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
  } catch { ctx = null; }
}

export function setEnabled(v) { enabled = !!v; }
export function isEnabled() { return enabled; }

export function play(kind) {
  if (!enabled || !ctx || ctx.state !== "running") return;
  let b = buffers.get(kind);
  if (b === undefined) { b = synth(kind); buffers.set(kind, b); }
  if (!b) return;
  const src = ctx.createBufferSource();
  src.buffer = b;
  src.connect(master);
  src.start();
}

/** Destino de audio para grabar clips (MediaRecorder). */
export function streamDestination() {
  if (!ctx) return null;
  const d = ctx.createMediaStreamDestination();
  master.connect(d);
  return d;
}
