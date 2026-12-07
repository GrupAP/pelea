// replay.js — KO replay (como replay.py): anillo de fotogramas reducidos de
// la pelea; al KO se congela una copia y se reproduce en cámara lenta.
// Además: CLIP del KO como video (MediaRecorder) para compartir.
import { CONFIG as C } from "./data.js";

const RW = 480, RH = 270;
const KEEP = Math.round(2.4 * C.REPLAY_FPS);    // ~2.4 s antes del KO

function mk() {
  const c = document.createElement("canvas");
  c.width = RW; c.height = RH;
  return c;
}

export class ReplayBuffer {
  constructor() {
    this.ring = Array.from({ length: Math.round(C.REPLAY_SECONDS * C.REPLAY_FPS) }, mk);
    this.n = 0; this.head = 0; this.last = -1e9;
  }
  clear() { this.n = 0; this.head = 0; this.last = -1e9; }
  push(src, now) {
    if (now - this.last < 1 / C.REPLAY_FPS) return;
    this.last = now;
    const c = this.ring[this.head];
    const x = c.getContext("2d");
    x.imageSmoothingEnabled = true;
    x.drawImage(src, 0, 0, RW, RH);
    this.head = (this.head + 1) % this.ring.length;
    this.n = Math.min(this.ring.length, this.n + 1);
  }
  /** Copia de los últimos fotogramas (no la pisa el siguiente round). */
  snapshot() {
    const out = [];
    const k = Math.min(this.n, KEEP);
    for (let i = k; i >= 1; i--) {
      const src = this.ring[(this.head - i + this.ring.length) % this.ring.length];
      const c = mk();
      c.getContext("2d").drawImage(src, 0, 0);
      out.push(c);
    }
    return out;
  }
}

export class ReplayPlayer {
  constructor(frames) {
    this.frames = frames;
    this.interval = 1 / C.REPLAY_FPS / C.SLOWMO_FACTOR;
    this.total = frames.length * this.interval;
    this.hold = C.REPLAY_HOLD_SECS;
    this.start = null;
  }
  begin(now) { this.start = now; }
  frameAt(now) {
    if (this.start === null || !this.frames.length) return null;
    const t = now - this.start;
    if (t < this.total) return this.frames[Math.min(this.frames.length - 1, Math.floor(t / this.interval))];
    return this.frames[this.frames.length - 1];
  }
  progress(now) { return this.start === null || this.total <= 0 ? 1 : Math.max(0, Math.min(1, (now - this.start) / this.total)); }
  get duration() { return this.total + this.hold; }
}

function pickMime() {
  const cands = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  if (typeof MediaRecorder === "undefined") return null;
  return cands.find((m) => MediaRecorder.isTypeSupported?.(m)) || null;
}

/**
 * Graba el clip del KO: cámara lenta + marca + link de la sala, en un video
 * real (mp4 o webm según el navegador). drawOverlay(ctx, k) pinta encima.
 */
export async function recordClip(frames, drawOverlay, audioDest = null) {
  const mime = pickMime();
  if (!mime || !frames.length) return null;
  const c = document.createElement("canvas");
  c.width = 960; c.height = 540;
  const ctx = c.getContext("2d");
  const stream = c.captureStream(30);
  if (audioDest) for (const t of audioDest.stream.getAudioTracks()) stream.addTrack(t);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => { rec.onstop = res; });
  rec.start(250);
  const interval = 1 / C.REPLAY_FPS / C.SLOWMO_FACTOR;
  const total = frames.length * interval + 1.6;
  const t0 = performance.now() / 1000;
  await new Promise((resolve) => {
    const step = () => {
      const t = performance.now() / 1000 - t0;
      const fr = frames[Math.min(frames.length - 1, Math.floor(t / interval))];
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(fr, 0, 0, 960, 540);
      drawOverlay(ctx, Math.min(1, t / total), t);
      if (t < total) requestAnimationFrame(step);
      else resolve();
    };
    step();
  });
  rec.stop();
  await done;
  const type = mime.split(";")[0];
  return new File([new Blob(chunks, { type })], `peleap-ko.${type === "video/mp4" ? "mp4" : "webm"}`, { type });
}
