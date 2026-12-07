// puppet.js — un CUERPO SINTÉTICO: genera los 33 landmarks de MediaPipe
// (en un fotograma virtual 640x480, ya espejado) y dibuja su silueta.
// Pasa por el MISMO pipeline que la cámara (ActionDetector -> combate ->
// red), así que sirve para:
//   - la CPU (sparring),
//   - jugar sin cámara (teclado / botones táctiles),
//   - las pruebas automáticas de punta a punta.
// Los golpes salen de movimientos reales del esqueleto (recoger -> lanzar),
// no de atajos: si el detector cambia, el títere lo sigue respetando.
import { canvas, buildCut } from "./cutout.js";

const FW = 640, FH = 480;

// pose base de guardia de boxeador (espejado: lado izquierdo del cuerpo a x-)
function basePose(px, bob) {
  const P = Array.from({ length: 33 }, () => [px, 0.5]);
  const s = (i, dx, y) => { P[i] = [px + dx, y + bob]; };
  s(0, 0.0, 0.20);
  s(1, -0.012, 0.185); s(2, -0.018, 0.185); s(3, -0.024, 0.186);
  s(4, 0.012, 0.185); s(5, 0.018, 0.185); s(6, 0.024, 0.186);
  s(7, -0.040, 0.205); s(8, 0.040, 0.205);
  s(9, -0.012, 0.235); s(10, 0.012, 0.235);
  s(11, -0.062, 0.320); s(12, 0.062, 0.320);
  s(13, -0.095, 0.440); s(14, 0.100, 0.440);      // codos recogidos
  s(15, -0.045, 0.370); s(16, 0.050, 0.370);      // puños a la altura del pecho
  s(17, -0.048, 0.360); s(18, 0.054, 0.360);
  s(19, -0.042, 0.355); s(20, 0.048, 0.355);
  s(21, -0.040, 0.365); s(22, 0.045, 0.365);
  s(23, -0.042, 0.580); s(24, 0.042, 0.580);
  s(25, -0.058, 0.740); s(26, 0.058, 0.740);
  s(27, -0.060, 0.900); s(28, 0.060, 0.900);
  s(29, -0.070, 0.920); s(30, 0.070, 0.920);
  s(31, -0.040, 0.935); s(32, 0.090, 0.935);
  return P;
}

const easeOut = (k) => 1 - (1 - k) * (1 - k);
const lerp = (a, b, k) => a + (b - a) * k;

export class Puppet {
  constructor({ x = 0.42, colors = null } = {}) {
    this.px = x;              // centro de cadera en el fotograma (0..1)
    this.vx = 0;
    this.move = 0;            // -1..1 (intención de moverse)
    this.guard = false;
    this.anims = [];          // {kind, side, t0, dur, heavy}
    this.colors = colors || { skin: "#c98f62", shirt: "#e9e4d6", pants: "#3a3550", shoe: "#1a1622" };
    this._cv = canvas(FW, FH);
    this._ctx = this._cv.getContext("2d", { willReadFrequently: true });
    this._lastT = null;
  }

  // ---- órdenes (teclado / táctil / CPU) ----
  punch(side = "R", heavy = false, now = performance.now() / 1000) {
    if (this.anims.some((a) => a.kind === "punch" && a.side === side)) return;
    // lanzamiento LINEAL: la velocidad de la muñeca define si es HEAVY
    // (HEAVY_SPEED = 2.3 fotogramas/s): normal ~1.4, pesado ~3.4
    const L = heavy ? 0.09 : 0.22;
    this.anims.push({ kind: "punch", side, t0: now, L, H: 0.08, R: 0.18, dur: L + 0.26, heavy });
  }
  kick(side = "R", heavy = false, now = performance.now() / 1000) {
    if (this.anims.some((a) => a.kind === "kick")) return;
    const L = heavy ? 0.14 : 0.32;
    this.anims.push({ kind: "kick", side, t0: now, L, H: 0.12, R: 0.22, dur: L + 0.34, heavy });
  }
  special(now = performance.now() / 1000) {
    if (this.anims.some((a) => a.kind === "special")) return;
    this.anims.push({ kind: "special", t0: now, dur: 0.6 });
  }
  setGuard(on) { this.guard = !!on; }
  setMove(v) { this.move = Math.max(-1, Math.min(1, v)); }

  /** Avanza el cuerpo y devuelve un resultado con la forma de Vision.take(). */
  step(t) {
    const dt = this._lastT === null ? 1 / 60 : Math.min(0.1, t - this._lastT);
    this._lastT = t;
    // movimiento con inercia leve; la ganancia del ring (MOVE_GAIN) la pone combat
    const target = this.move * 0.42;
    this.vx += (target - this.vx) * Math.min(1, dt * 10);
    this.px = Math.max(0.12, Math.min(0.88, this.px + this.vx * dt));

    const bob = Math.sin(t * 5.2) * 0.004 + (Math.abs(this.vx) > 0.02 ? Math.abs(Math.sin(t * 14)) * -0.008 : 0);
    const P = basePose(this.px, bob);
    const set = (i, x, y) => { P[i] = [x, y]; };
    const px = this.px;

    // guardia: puños a la cara (bloqueo); se sube rápido -> el detector ve el parry
    let guardK = this._guardK ?? 0;
    guardK += ((this.guard ? 1 : 0) - guardK) * Math.min(1, dt * 22);
    this._guardK = guardK;
    if (guardK > 0.01) {
      for (const [w, e, dx, edx] of [[15, 13, -0.028, -0.10], [16, 14, 0.028, 0.10]]) {
        P[w] = [lerp(P[w][0], px + dx, guardK), lerp(P[w][1], 0.215 + bob, guardK)];
        P[e] = [lerp(P[e][0], px + edx, guardK), lerp(P[e][1], 0.36 + bob, guardK)];
      }
    }

    this.anims = this.anims.filter((a) => t - a.t0 < a.dur);
    for (const a of this.anims) {
      const k = (t - a.t0) / a.dur;
      const e = t - a.t0;
      const phase = () => (e < a.L ? e / a.L : e < a.L + a.H ? 1 : Math.max(0, 1 - (e - a.L - a.H) / a.R));
      if (a.kind === "punch") {
        const out = phase();
        const right = a.side === "R";
        const [sh, el, wr] = right ? [12, 14, 16] : [11, 13, 15];
        const reach = a.heavy ? 0.34 : 0.30;
        const sx = P[sh][0], sy = P[sh][1];
        const tx = sx + (right ? reach : reach + 0.124), ty = sy + 0.005;
        P[wr] = [lerp(P[wr][0], tx, out), lerp(P[wr][1], ty, out)];
        P[el] = [lerp(P[el][0], (sx + tx) / 2, out), lerp(P[el][1], sy + 0.01, out)];
        for (const h of right ? [18, 20, 22] : [17, 19, 21]) P[h] = [P[wr][0] + 0.01, P[wr][1]];
      } else if (a.kind === "kick") {
        const out = phase();
        const [kn, an, he, ft] = [26, 28, 30, 32];
        const hipX = P[24][0], hipY = P[24][1];
        P[kn] = [lerp(P[kn][0], hipX + 0.13, out), lerp(P[kn][1], hipY - 0.02, out)];
        P[an] = [lerp(P[an][0], hipX + 0.27, out), lerp(P[an][1], hipY - 0.24, out)];
        P[he] = [lerp(P[he][0], hipX + 0.26, out), lerp(P[he][1], hipY - 0.22, out)];
        P[ft] = [lerp(P[ft][0], hipX + 0.32, out), lerp(P[ft][1], hipY - 0.27, out)];
      } else if (a.kind === "special") {
        const up = k < 0.25 ? easeOut(k / 0.25) : k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
        for (const [w, e, dx] of [[15, 13, -0.09], [16, 14, 0.09]]) {
          P[w] = [lerp(P[w][0], px + dx, up), lerp(P[w][1], 0.03 + bob, up)];
          P[e] = [lerp(P[e][0], px + dx * 0.9, up), lerp(P[e][1], 0.15 + bob, up)];
        }
      }
    }
    void set;
    const lms = P.map(([x, y]) => ({ x, y }));
    const built = this._draw(lms);
    return { t, lms, crop: built.crop, frameWH: [FW, FH], built: built.b, video: null };
  }

  // Silueta pixel del títere a partir de los landmarks.
  _draw(lms) {
    const ctx = this._ctx;
    ctx.clearRect(0, 0, FW, FH);
    const p = (i) => [lms[i].x * FW, lms[i].y * FH];
    const line = (a, b, w, col) => {
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(...p(a)); ctx.lineTo(...p(b)); ctx.stroke();
    };
    const { skin, shirt, pants, shoe } = this.colors;
    // piernas
    for (const [h, k, a, f] of [[23, 25, 27, 31], [24, 26, 28, 32]]) {
      line(h, k, 30, pants); line(k, a, 24, pants); line(a, f, 16, shoe);
    }
    // torso
    ctx.fillStyle = shirt;
    ctx.beginPath();
    const [l1, r1, r2, l2] = [p(11), p(12), p(24), p(23)];
    ctx.moveTo(l1[0] - 8, l1[1] - 4); ctx.lineTo(r1[0] + 8, r1[1] - 4);
    ctx.lineTo(r2[0] + 10, r2[1] + 8); ctx.lineTo(l2[0] - 10, l2[1] + 8);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = pants;
    ctx.fillRect(l2[0] - 12, l2[1] - 6, r2[0] - l2[0] + 24, 22);
    // brazos (brazo trasero primero)
    for (const [s, e, w] of [[11, 13, 15], [12, 14, 16]]) {
      line(s, e, 22, shirt); line(e, w, 18, skin);
      const [wx, wy] = p(w);
      ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(wx, wy, 12, 0, Math.PI * 2); ctx.fill();
    }
    // cuello + cabeza (la pieza de la leyenda va encima)
    line(0, 0, 0, skin);
    const [nx, ny] = p(0);
    ctx.fillStyle = skin;
    ctx.fillRect(nx - 9, ny + 8, 18, (p(11)[1] - ny) - 4);
    ctx.beginPath(); ctx.ellipse(nx, ny - 6, 25, 31, 0, 0, Math.PI * 2); ctx.fill();

    // recorte: bbox de lo dibujado (+ margen 10 como make_cutout)
    let minX = FW, minY = FH, maxX = 0, maxY = 0;
    for (const q of lms) {
      minX = Math.min(minX, q.x * FW); maxX = Math.max(maxX, q.x * FW);
      minY = Math.min(minY, q.y * FH); maxY = Math.max(maxY, q.y * FH);
    }
    const crop = [Math.max(0, Math.floor(minX - 32)), Math.max(0, Math.floor(minY - 52)),
                  Math.min(FW, Math.ceil(maxX + 32)), Math.min(FH, Math.ceil(maxY + 20))];
    const b = buildCut(this._cv, crop, null, FW);
    return { crop, b };
  }
}
