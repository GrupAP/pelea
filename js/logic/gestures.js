// gestures.js — port 1:1 de gestures.py (ActionDetector).
// Pose -> (attacks, guard). Puñetazo/patada por máquina de estados
// (recoger -> velocidad -> extender), bloqueo, parry y pose de especial.
// Umbrales: data.GESTURES (generado desde gestures.py). Módulo PURO.
import { GESTURES as G } from "../data.js";

const NOSE = 0;
const L_SHOULDER = 11, R_SHOULDER = 12;
const L_ELBOW = 13, R_ELBOW = 14;
const L_WRIST = 15, R_WRIST = 16;
const L_HIP = 23, R_HIP = 24;
const L_ANKLE = 27, R_ANKLE = 28;

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const r2 = (v) => Math.round(v * 100) / 100;

export class ActionDetector {
  constructor() {
    this._prev = new Map();
    this._prevT = null;
    this._last = new Map();
    this._armed = { PUNCH_R: true, PUNCH_L: true, KICK_R: true, KICK_L: true };
    this._fast = new Map();
    this._wasBlocking = false;
    this._guardFast = -1e9;
    this._prevWy = null;
    this._superArmed = true;
    this.debug = {};
  }

  _speed(idx, lm, dt) {
    const p = lm[idx];
    const prev = this._prev.get(idx);
    this._prev.set(idx, [p.x, p.y]);
    if (prev === undefined || dt <= 0) return 0.0;
    return Math.hypot(p.x - prev[0], p.y - prev[1]) / dt;
  }

  static _ext(lm, s, e, w) {
    const full = dist(lm[s], lm[e]) + dist(lm[e], lm[w]);
    return full > 1e-6 ? dist(lm[s], lm[w]) / full : 0.0;
  }

  _ready(name, now) {
    const last = this._last.has(name) ? this._last.get(name) : -1e9;
    if (now - last >= G.COOLDOWN) {
      this._last.set(name, now);
      return true;
    }
    return false;
  }

  _isFast(name, now) {
    const f = this._fast.has(name) ? this._fast.get(name) : -1e9;
    return now - f < G.FAST_WINDOW;
  }

  _edgeFire(name, value, hi, lo, now) {
    if (value < lo) this._armed[name] = true;
    const recentFast = this._isFast(name, now);
    if (this._armed[name] && value > hi && recentFast && this._ready(name, now)) {
      this._armed[name] = false;
      return true;
    }
    return false;
  }

  /** lm: 33 puntos {x,y} normalizados; now: segundos. */
  update(lm, now) {
    // Python: dt = (now - prev_t) if prev_t else 1/30  (prev_t=0 cuenta como falso)
    const dt = this._prevT ? now - this._prevT : 1 / 30;
    this._prevT = now;
    const attacks = [];
    this.debug = {};

    for (const [name, sh, el, wr] of [["PUNCH_R", R_SHOULDER, R_ELBOW, R_WRIST],
                                       ["PUNCH_L", L_SHOULDER, L_ELBOW, L_WRIST]]) {
      const spd = this._speed(wr, lm, dt);
      if (spd > G.PUNCH_SPEED) this._fast.set(name, now);
      const ext = ActionDetector._ext(lm, sh, el, wr);
      if (this._edgeFire(name, ext, G.EXT_HI, G.EXT_LO, now)) {
        attacks.push({ move: name, speed: r2(spd) });
      }
      this.debug[name] = { v: r2(ext), spd: r2(spd), armed: this._armed[name],
                           fast: this._isFast(name, now) };
    }

    const hipY = (lm[L_HIP].y + lm[R_HIP].y) / 2;
    for (const [name, ank] of [["KICK_R", R_ANKLE], ["KICK_L", L_ANKLE]]) {
      const spd = this._speed(ank, lm, dt);
      if (spd > G.KICK_SPEED) this._fast.set(name, now);
      const lift = hipY - lm[ank].y;
      if (this._edgeFire(name, lift, G.KICK_HI, G.KICK_LO, now)) {
        attacks.push({ move: name, speed: r2(spd) });
      }
      this.debug[name] = { v: r2(lift), spd: r2(spd), armed: this._armed[name],
                           fast: this._isFast(name, now) };
    }

    const wy = Math.min(lm[L_WRIST].y, lm[R_WRIST].y);
    if (this._prevWy !== null && dt > 0) {
      const up = (this._prevWy - wy) / dt;
      if (up > G.PARRY_SPEED) this._guardFast = now;
    }
    this._prevWy = wy;

    const shoulderW = dist(lm[L_SHOULDER], lm[R_SHOULDER]) || 1e-6;
    const near = shoulderW * G.BLOCK_FACTOR;
    const yUp = lm[NOSE].y + G.BLOCK_Y_TOL;
    const blocking = dist(lm[L_WRIST], lm[NOSE]) < near &&
                     dist(lm[R_WRIST], lm[NOSE]) < near &&
                     lm[L_WRIST].y < yUp && lm[R_WRIST].y < yUp;

    const parry = blocking && !this._wasBlocking && (now - this._guardFast) < G.FAST_WINDOW;
    this._wasBlocking = blocking;

    const bothUp = lm[L_WRIST].y < lm[NOSE].y - G.SUPER_RAISE &&
                   lm[R_WRIST].y < lm[NOSE].y - G.SUPER_RAISE;
    let superPose = false;
    if (!bothUp) {
      this._superArmed = true;
    } else {
      const ls = this._last.has("SUPER") ? this._last.get("SUPER") : -1e9;
      if (this._superArmed && now - ls >= G.SUPER_COOLDOWN) {
        this._last.set("SUPER", now);
        this._superArmed = false;
        superPose = true;
      }
    }

    const guard = { blocking, parry, super: superPose };
    this.debug.blocking = blocking;
    this.debug.parry = parry;
    this.debug.super = superPose;
    return [attacks, guard];
  }
}
