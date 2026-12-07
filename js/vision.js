// vision.js — cámara + MediaPipe Pose (Tasks API, el mismo modelo
// pose_landmarker_lite que el escritorio) + recorte de la persona.
// Corre en el navegador: nada se instala. GPU si se puede, si no CPU.
import { CONFIG as C } from "./data.js";
import { canvas, maskBBox, buildCut, encodeCut } from "./cutout.js";

const BASE = new URL("../vendor/", import.meta.url).href;

export class Vision {
  constructor() {
    this.video = null;
    this.stream = null;
    this.landmarker = null;
    this.mirror = true;
    this.frame = null;              // canvas del fotograma (espejado)
    this.latest = null;             // resultado nuevo aún no consumido
    this.fps = 0;
    this.delegate = null;
    this.error = null;
    this.ready = false;
    this._lastVideoTime = -1;
    this._lastTs = -1;
    this._lastVideoSend = 0;
    this._encoding = false;
    this._frames = 0; this._fpsT0 = performance.now();
    this.bg = null;                 // fondo del entorno (arena "Pelea en Casa")
    this.wantBg = false;            // solo se calcula si la arena lo usa
    this._bgT = 0;
    this._bgCtx = null;
  }

  /** Pide la cámara. Lanza si el usuario la niega o no hay cámara. */
  async openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no da acceso a la cámara");
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    const v = document.createElement("video");
    v.playsInline = true; v.muted = true; v.autoplay = true;
    v.srcObject = this.stream;
    await v.play();
    this.video = v;
  }

  /** Carga MediaPipe (wasm + modelo servidos junto a la página). */
  async loadModel(onProgress) {
    const { FilesetResolver, PoseLandmarker } = await import(BASE + "tasks-vision/vision_bundle.mjs");
    onProgress?.(0.4);
    const fileset = await FilesetResolver.forVisionTasks(BASE + "tasks-vision/wasm");
    onProgress?.(0.6);
    this._fileset = fileset; this._PL = PoseLandmarker;
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: BASE + "pose_landmarker_lite.task", delegate },
      runningMode: "VIDEO", numPoses: 1, outputSegmentationMasks: true,
    });
    this._opts = opts;
    const want = new URLSearchParams(location.search).get("delegate");
    try {
      if (want === "CPU") throw new Error("CPU pedido");
      this.landmarker = await PoseLandmarker.createFromOptions(fileset, opts("GPU"));
      this.delegate = "GPU";
    } catch (e) {
      console.warn("[vision] GPU no disponible, uso CPU:", e);
      this.landmarker = await PoseLandmarker.createFromOptions(fileset, opts("CPU"));
      this.delegate = "CPU";
    }
    onProgress?.(1);
    this.ready = true;
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video = null;
  }

  /** Procesa el fotograma nuevo de la cámara (si lo hay). Llamar cada frame. */
  tick() {
    const v = this.video;
    if (!v || !this.landmarker || v.readyState < 2) return;
    if (v.currentTime === this._lastVideoTime) return;
    this._lastVideoTime = v.currentTime;
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return;
    const k = Math.min(1, 640 / Math.max(vw, vh));
    const fw = Math.round(vw * k), fh = Math.round(vh * k);
    if (!this.frame || this.frame.width !== fw || this.frame.height !== fh) {
      this.frame = canvas(fw, fh);
      this._fctx = this.frame.getContext("2d", { willReadFrequently: true });
    }
    const ctx = this._fctx;
    ctx.save();
    if (this.mirror) { ctx.translate(fw, 0); ctx.scale(-1, 1); }
    ctx.drawImage(v, 0, 0, fw, fh);
    ctx.restore();

    let ts = Math.floor(performance.now());
    if (ts <= this._lastTs) ts = this._lastTs + 1;
    this._lastTs = ts;
    const t = performance.now() / 1000;
    let result = null;
    try {
      this.landmarker.detectForVideo(this.frame, ts, (res) => {
        const lms = res.landmarks && res.landmarks[0] ? res.landmarks[0].map((p) => ({ x: p.x, y: p.y })) : null;
        let crop = null, built = null, mask = null;
        if (res.segmentationMasks && res.segmentationMasks[0]) {
          const m = res.segmentationMasks[0];
          mask = m.getAsFloat32Array();
          let mx = 0;
          for (let i = 0; i < mask.length; i += 97) if (mask[i] > mx) mx = mask[i];
          this.maskInfo = { w: m.width, h: m.height, max: mx, n: mask.length, fw, fh };
          // Algunos GPU (drivers por software, ciertos móviles) no pueden
          // leer la máscara float: hay pose pero la máscara llega vacía.
          // Tras unos cuadros así, se pasa a CPU (más lento pero correcto).
          if (lms && mx === 0 && this.delegate === "GPU") this._emptyMasks = (this._emptyMasks || 0) + 1;
          else this._emptyMasks = 0;
          if (m.width === fw && m.height === fh) {
            crop = maskBBox(mask, fw, fh);
            if (crop) built = buildCut(this.frame, crop, mask, fw);
          }
        }
        if (this.wantBg && t - this._bgT > 0.25) { this._bgT = t; this._updateBackground(mask, fw, fh); }
        result = { t, lms, crop, frameWH: [fw, fh], built, video: null };
      });
    } catch (e) {
      this.error = String(e);
      return;
    }
    if (this._emptyMasks > 6 && !this._switching) this._toCpu();
    if (!result) return;
    this._frames++;
    const el = performance.now() - this._fpsT0;
    if (el > 1000) { this.fps = (this._frames * 1000) / el; this._frames = 0; this._fpsT0 = performance.now(); }
    this.latest = result;
  }

  async _toCpu() {
    this._switching = true;
    console.warn("[vision] máscara vacía en GPU: cambio a CPU");
    try {
      const lm = await this._PL.createFromOptions(this._fileset, this._opts("CPU"));
      const old = this.landmarker;
      this.landmarker = lm;
      this.delegate = "CPU";
      this._lastTs = -1;
      old?.close?.();
    } catch (e) { this.error = String(e); }
    this._emptyMasks = 0;
  }

  /** Último resultado nuevo (una sola vez), como VisionWorker.take(). */
  take() { const r = this.latest; this.latest = null; return r; }

  // Fondo de "Pelea en Casa": promedio lento del entorno SIN la persona,
  // en mosaico grueso (como vision.BackgroundPlate, a baja resolución).
  _updateBackground(mask, fw, fh) {
    const bw = 120, bh = Math.round((120 * fh) / fw);
    if (!this.bg) {
      this.bg = canvas(bw, bh);
      this._bgCtx = this.bg.getContext("2d", { willReadFrequently: true });
      this._bgAcc = null;
    }
    if (!this._tmp) { this._tmp = canvas(bw, bh); this._tctx = this._tmp.getContext("2d", { willReadFrequently: true }); }
    this._tctx.drawImage(this.frame, 0, 0, bw, bh);
    const px = this._tctx.getImageData(0, 0, bw, bh).data;
    if (!this._bgAcc) this._bgAcc = { rgb: new Float32Array(bw * bh * 3), seen: new Uint8Array(bw * bh) };
    const acc = this._bgAcc;
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const i = y * bw + x;
        let person = false;
        if (mask) {
          // dilatación barata: mirar un vecindario en la máscara completa
          const mx = Math.floor(((x + 0.5) * fw) / bw), my = Math.floor(((y + 0.5) * fh) / bh);
          for (let dy = -12; dy <= 12 && !person; dy += 6)
            for (let dx = -12; dx <= 12 && !person; dx += 6) {
              const xx = mx + dx, yy = my + dy;
              if (xx >= 0 && yy >= 0 && xx < fw && yy < fh && mask[yy * fw + xx] > 0.3) person = true;
            }
        }
        if (person) continue;
        const a = acc.seen[i] ? 0.06 : 1.0;   // primera vez: asignación dura (sin fantasma)
        acc.seen[i] = 1;
        for (let c = 0; c < 3; c++) acc.rgb[i * 3 + c] += (px[i * 4 + c] - acc.rgb[i * 3 + c]) * a;
      }
    }
    // Las zonas nunca vistas (tapadas desde el inicio) toman el promedio.
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let i = 0; i < bw * bh; i++) if (acc.seen[i]) { sr += acc.rgb[i * 3]; sg += acc.rgb[i * 3 + 1]; sb += acc.rgb[i * 3 + 2]; n++; }
    const img = this._bgCtx.createImageData(bw, bh);
    for (let i = 0; i < bw * bh; i++) {
      const s = acc.seen[i];
      img.data[i * 4] = s ? acc.rgb[i * 3] : n ? sr / n : 30;
      img.data[i * 4 + 1] = s ? acc.rgb[i * 3 + 1] : n ? sg / n : 30;
      img.data[i * 4 + 2] = s ? acc.rgb[i * 3 + 2] : n ? sb / n : 40;
      img.data[i * 4 + 3] = 255;
    }
    this._bgCtx.putImageData(img, 0, 0);
  }

  /** Codifica PAJ1 del resultado si toca (VIDEO_FPS); asíncrono, sin bloquear. */
  maybeEncode(res, onBytes) {
    if (!res?.built || this._encoding) return;
    if (res.t - this._lastVideoSend < 1 / C.VIDEO_FPS) return;
    this._lastVideoSend = res.t;
    this._encoding = true;
    encodeCut(res.built).then((b) => b && onBytes(b)).finally(() => { this._encoding = false; });
  }
}
