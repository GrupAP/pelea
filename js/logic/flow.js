// flow.js — port de flow.py: selección compartida modo/avatar/arena.
// La AUTORIDAD (P1) fija modo/arena y las transiciones; el avatar lo elige
// cada uno. Todo id de red pasa por sanitizeSel (whitelist). PURO.
import { CONFIG as C, ARENAS, AVATARES, ARENA_IDS, AVATAR_IDS, MODO_IDS } from "../data.js";

export const PASOS = ["MODE_SEL", "AVATAR_SEL", "ARENA_SEL"];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export const validArena = (a) => typeof a === "string" && has(ARENAS, a);
export const validAvatar = (a) => typeof a === "string" && has(AVATARES, a);
export const validMode = (m) => typeof m === "string" && has(C.PARTY_MODES, m);

export function sanitizeSel(what, sid) {
  if (typeof sid !== "string" || sid.length > C.SEL_ID_MAX) return null;
  if (what === "mode") return validMode(sid) ? sid : null;
  if (what === "avatar") return validAvatar(sid) ? sid : null;
  if (what === "arena") return validArena(sid) ? sid : null;
  return null;
}

export class Seleccion {
  constructor(autoridad = true) {
    this.autoridad = !!autoridad;
    this.reset();
  }
  reset() {
    this.mode = "NORMAL";
    this.arena = C.ARENA_DEFAULT;
    this.myAvatar = C.AVATAR_DEFAULT;
    this.oppAvatar = C.AVATAR_DEFAULT;
    this.modeOk = false; this.arenaOk = false; this.myAvOk = false; this.oppAvOk = false;
  }
  static _ciclar(ids, actual, delta) {
    const i = ids.indexOf(actual);
    if (i < 0) return ids[0];
    return ids[(((i + delta) % ids.length) + ids.length) % ids.length];
  }
  _evento(what, id, ok) { return { type: "sel", what, id, ok: !!ok }; }

  mover(what, delta) {
    if (what === "mode") {
      if (!this.autoridad || this.modeOk) return null;
      this.mode = Seleccion._ciclar(MODO_IDS, this.mode, delta);
      return this._evento("mode", this.mode, false);
    }
    if (what === "arena") {
      if (!this.autoridad || this.arenaOk) return null;
      this.arena = Seleccion._ciclar(ARENA_IDS, this.arena, delta);
      return this._evento("arena", this.arena, false);
    }
    if (what === "avatar") {
      if (this.myAvOk) return null;
      this.myAvatar = Seleccion._ciclar(AVATAR_IDS, this.myAvatar, delta);
      return this._evento("avatar", this.myAvatar, false);
    }
    return null;
  }
  /** Fija el cursor directamente (toque en pantalla) — mismo evento que mover. */
  elegir(what, id) {
    if (sanitizeSel(what, id) === null) return null;
    if (what === "mode") { if (!this.autoridad || this.modeOk) return null; this.mode = id; }
    else if (what === "arena") { if (!this.autoridad || this.arenaOk) return null; this.arena = id; }
    else if (what === "avatar") { if (this.myAvOk) return null; this.myAvatar = id; }
    return this._evento(what, id, false);
  }
  confirmar(what) {
    if (what === "mode" && this.autoridad && !this.modeOk) {
      this.modeOk = true; return this._evento("mode", this.mode, true);
    }
    if (what === "arena" && this.autoridad && !this.arenaOk) {
      this.arenaOk = true; return this._evento("arena", this.arena, true);
    }
    if (what === "avatar" && !this.myAvOk) {
      this.myAvOk = true; return this._evento("avatar", this.myAvatar, true);
    }
    return null;
  }
  entrar(paso) {
    if (paso === "MODE_SEL") this.modeOk = false;
    else if (paso === "AVATAR_SEL") { this.myAvOk = false; this.oppAvOk = false; }
    else if (paso === "ARENA_SEL") this.arenaOk = false;
  }
  aplicar(ev) {
    const what = ev.what;
    const sid = sanitizeSel(what, ev.id);
    if (sid === null) return false;
    const ok = !!ev.ok;
    if (what === "mode" && !this.autoridad) { this.mode = sid; this.modeOk = ok; }
    else if (what === "arena" && !this.autoridad) { this.arena = sid; this.arenaOk = ok; }
    else if (what === "avatar") { this.oppAvatar = sid; this.oppAvOk = ok; }
    else return false;
    return true;
  }
  avataresListos(conRival) { return this.myAvOk && (this.oppAvOk || !conRival); }
  pasoListo(paso, conRival = true) {
    if (paso === "MODE_SEL") return this.modeOk;
    if (paso === "AVATAR_SEL") return this.avataresListos(conRival);
    if (paso === "ARENA_SEL") return this.arenaOk;
    return false;
  }
  eventosEstado() {
    const evs = [this._evento("avatar", this.myAvatar, this.myAvOk)];
    if (this.autoridad) {
      evs.push(this._evento("mode", this.mode, this.modeOk));
      evs.push(this._evento("arena", this.arena, this.arenaOk));
    }
    return evs;
  }
}

export const flowEvent = (to) => ({ type: "flow", to });
export function flowValido(ev) {
  return ["MODE_SEL", "AVATAR_SEL", "ARENA_SEL", "READY"].includes(ev.to) ? ev.to : null;
}
export function pasoAnterior(paso) {
  const i = PASOS.indexOf(paso);
  if (i >= 0) return i > 0 ? PASOS[i - 1] : null;
  if (paso === "READY") return PASOS[PASOS.length - 1];
  return null;
}
export function pasoSiguiente(paso) {
  const i = PASOS.indexOf(paso);
  if (i >= 0) return i + 1 < PASOS.length ? PASOS[i + 1] : "READY";
  return null;
}
