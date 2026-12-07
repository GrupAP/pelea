// combat.js — port de combat.py: geometría del ring, hitboxes, Fighter.
// Colisión con la MISMA transformación con la que se dibuja el recorte.
// Módulo PURO.
import { CONFIG as C } from "../data.js";
import * as specials from "./specials.js";

const W = C.SCENE_W, H = C.SCENE_H, FLOOR_Y = C.FLOOR_Y, FIGHTER_H = C.FIGHTER_H;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const r3 = (v) => Math.round(v * 1000) / 1000;
const int = Math.trunc;

export function ringX(nx) {
  return clamp(0.5 + (nx - 0.5) * C.MOVE_GAIN, 0.0, 1.0);
}

export function bodyXFrac(lms) {
  const nx = (lms[23].x + lms[24].x) / 2;
  return clamp(ringX(nx), 0.03, 0.97);
}

export function landmarkToScreen(lm, crop, frameWH, xf) {
  const [x1, y1, x2, y2] = crop;
  const [fw, fh] = frameWH;
  const cw = x2 - x1, ch = y2 - y1;
  if (cw <= 0 || ch <= 0) return null;
  const scale = FIGHTER_H / ch;
  const nw = cw * scale;
  const px1 = W * xf - nw / 2.0;
  const py1 = FLOOR_Y - FIGHTER_H;
  return [int(px1 + (lm.x * fw - x1) * scale), int(py1 + (lm.y * fh - y1) * scale)];
}

export function limbPoints(lms, crop, frameWH, xf) {
  const pts = {};
  for (const [name, idx] of Object.entries(C.STRIKE_IDX)) {
    const p = landmarkToScreen(lms[idx], crop, frameWH, xf);
    if (p) pts[name] = p;
  }
  return pts;
}

export function cutoutRect(cutWH, xf) {
  const [w, h] = cutWH;
  if (h <= 0) return hurtbox(xf);
  const scale = FIGHTER_H / h;
  const nw = w * scale;
  const x1 = W * xf - nw / 2.0;
  return [int(x1), FLOOR_Y - FIGHTER_H, int(x1 + nw), FLOOR_Y];
}

export function coreBoxFracs(lms, crop, frameWH) {
  const [x1, y1, x2, y2] = crop;
  const [fw, fh] = frameWH;
  const cw = x2 - x1, ch = y2 - y1;
  if (cw <= 0 || ch <= 0) return null;
  const xs = [], ys = [];
  for (const i of C.CORE_IDX) {
    xs.push((lms[i].x * fw - x1) / cw);
    ys.push((lms[i].y * fh - y1) / ch);
  }
  return [r3(clamp(Math.min(...xs), 0, 1)), r3(clamp(Math.min(...ys), 0, 1)),
          r3(clamp(Math.max(...xs), 0, 1)), r3(clamp(Math.max(...ys), 0, 1))];
}

export function headFracs(lms, crop, frameWH) {
  const [x1, y1, x2, y2] = crop;
  const [fw, fh] = frameWH;
  const cw = x2 - x1, ch = y2 - y1;
  if (cw <= 0 || ch <= 0) return null;
  const nose = lms[0], earL = lms[7], earR = lms[8];
  const faceW = Math.abs(earL.x - earR.x) * fw;
  return [r3(clamp((nose.x * fw - x1) / cw, 0, 1)),
          r3(clamp((nose.y * fh - y1) / ch, 0, 1)),
          r3(clamp(faceW / ch, 0.02, 0.4))];
}

export function headFromFracs(rect, fr) {
  const [rx1, ry1, rx2, ry2] = rect;
  return [int(rx1 + fr[0] * (rx2 - rx1)), int(ry1 + fr[1] * (ry2 - ry1)), fr[2] * (ry2 - ry1)];
}

export function boxFromFracs(rect, fr) {
  const [rx1, ry1, rx2, ry2] = rect;
  const rw = rx2 - rx1, rh = ry2 - ry1;
  return [int(rx1 + fr[0] * rw), int(ry1 + fr[1] * rh), int(rx1 + fr[2] * rw), int(ry1 + fr[3] * rh)];
}

export const espejoX = (xf) => 1.0 - xf;

export function espejoFracs(fr) {
  if (!fr) return fr;
  return [r3(1.0 - fr[2]), fr[1], r3(1.0 - fr[0]), fr[3]];
}

export function mirrorHead(fr) {
  if (!fr) return fr;
  return [r3(1.0 - fr[0]), fr[1], fr[2]];
}

export function hurtbox(xf) {
  return [int((xf - C.FIGHTER_HALF_W) * W), FLOOR_Y - FIGHTER_H,
          int((xf + C.FIGHTER_HALF_W) * W), FLOOR_Y];
}

export const pointIn = (p, b) => b[0] <= p[0] && p[0] <= b[2] && b[1] <= p[1] && p[1] <= b[3];

export function opponentHurtbox(oppCutWH, oppXf, oppHb) {
  if (!oppCutWH) return hurtbox(oppXf);
  const rect = cutoutRect(oppCutWH, oppXf);
  return oppHb ? boxFromFracs(rect, oppHb) : rect;
}

export function strikeHits(attacks, pts, ohb) {
  const hits = [];
  if (!ohb) return hits;
  for (const a of attacks) {
    const mv = typeof a === "string" ? a : a.move;
    const spd = typeof a === "string" ? 0.0 : (a.speed || 0.0);
    const p = pts[mv];
    if (p && pointIn(p, ohb)) {
      hits.push({ move: mv, point: p, speed: spd, heavy: spd >= C.HEAVY_SPEED });
    }
  }
  return hits;
}

export function baseDamage(move, heavy) {
  if (move === "SUPER") return C.SUPER_DMG;
  const base = move.startsWith("KICK") ? C.DMG.KICK : C.DMG.PUNCH;
  return heavy ? Math.max(base, C.HEAVY_DMG) : base;
}

export function outgoingDamage(move, heavy, comboMult = 1.0, counter = false, partyDmg = 1.0) {
  let dmg = baseDamage(move, heavy) * comboMult;
  if (counter) dmg *= C.COUNTER_BONUS;
  return dmg * partyDmg;
}

export class Fighter {
  constructor() { this.reset(); }

  reset() {
    this.hp = C.MAX_HP;
    this.pending = 0.0;
    this.energy = 0.0;
    this.flashUntil = 0.0;
    this.combo = 0;
    this.comboUntil = -1e9;
    this.parryUntil = -1e9;
    this.guardStart = null;
    this.status = {};
  }

  get superReady() { return this.energy >= C.SUPER_COST; }
  get ko() { return this.hp <= 0; }
  get hpInt() { return this.hp > 0 ? Math.ceil(this.hp - 1e-9) : 0; }

  addEnergy(amt) { this.energy = clamp(this.energy + amt, 0.0, C.ENERGY_MAX); }
  spendSuper() { this.energy = 0.0; }
  heal(amt) { this.hp = Math.min(C.MAX_HP - this.pending, this.hp + amt); }

  addStatus(name, secs, now) {
    const cur = name in this.status ? this.status[name] : -1e9;
    this.status[name] = Math.max(cur, now + secs);
  }
  hasStatus(name, now) { return (name in this.status ? this.status[name] : -1e9) > now; }
  activeStatuses(now) { return Object.keys(this.status).filter((n) => this.status[n] > now); }

  update(dt) {
    if (this.pending > 0 && dt > 0) {
      const drain = Math.min(this.pending, C.PENDING_DRAIN_PER_SEC * dt);
      this.pending -= drain;
      this.hp = Math.max(0.0, this.hp - drain);
    }
  }

  comboAlive(now) { return now <= this.comboUntil; }
  comboMult() {
    if (this.combo <= 1) return 1.0;
    return Math.min(C.COMBO_DMG_MAX, 1 + C.COMBO_DMG_STEP * (this.combo - 1));
  }

  setBlocking(blocking, now) {
    if (blocking && this.guardStart === null) this.guardStart = now;
    else if (!blocking) this.guardStart = null;
  }
  perfectWindow(now) {
    return this.guardStart !== null && now - this.guardStart <= C.PERFECT_BLOCK_WINDOW;
  }

  takeHit(dmg, now, blocking, move = "PUNCH") {
    if (this.hasStatus(specials.INVULNERABLE, now)) {
      return { applied: 0, immediate: 0, pending: 0, perfect: false, blocked: false, dodged: true };
    }
    if (this.hasStatus(specials.ARMOR, now)) dmg *= specials.ARMOR_REDUCE;
    let perfect = false, reduce;
    if (blocking) {
      if (this.perfectWindow(now)) {
        reduce = C.PERFECT_BLOCK_REDUCE;
        perfect = true;
        this.parryUntil = now + C.COUNTER_WINDOW;
        this.addEnergy(C.ENERGY_ON_PARRY);
      } else {
        reduce = C.BLOCK_REDUCE;
      }
    } else {
      reduce = 1.0;
    }
    const eff = dmg * reduce;
    const pendingAdd = move === "SUPER" ? 0.0 : eff * C.PENDING_FRACTION;
    const immediate = eff - pendingAdd;
    this.hp = Math.max(0.0, this.hp - immediate);
    this.pending = Math.min(C.MAX_HP - this.hp, this.pending + pendingAdd);
    this.flashUntil = now + 0.25;
    if (!perfect) this.addEnergy(C.ENERGY_ON_TAKE);
    return { applied: eff, immediate, pending: pendingAdd, perfect,
             blocked: blocking && !perfect, dodged: false };
  }

  registerLanded(now) {
    this.combo = this.comboAlive(now) ? this.combo + 1 : 1;
    this.comboUntil = now + C.COMBO_WINDOW;
    this.addEnergy(C.ENERGY_ON_HIT);
    return this.combo;
  }
  counterActive(now) { return now <= this.parryUntil; }
  consumeCounter(now) {
    const a = this.counterActive(now);
    this.parryUntil = -1e9;
    return a;
  }
}
