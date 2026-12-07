// party.js — port de party.py: eventos temporales en rotación determinista. PURO.
import { CONFIG as C } from "../data.js";

export class Party {
  constructor(enabled = false) {
    this.enabled = enabled; this._event = null; this._nextAt = null; this._i = 0;
  }
  maybeTrigger(now) {
    if (!this.enabled) return null;
    if (this._nextAt === null) { this._nextAt = now + C.PARTY_EVENT_EVERY; return null; }
    if (now >= this._nextAt && this.active(now) === null) {
      const ev = C.PARTY_EVENTS[this._i % C.PARTY_EVENTS.length];
      this._i += 1;
      this._event = { ...ev, until: now + (ev.secs ?? 8.0) };
      this._nextAt = now + C.PARTY_EVENT_EVERY;
      return this._event;
    }
    return null;
  }
  active(now) {
    if (this._event && now < this._event.until) return this._event;
    this._event = null;
    return null;
  }
  dmgMult(now) { const e = this.active(now); return e ? (e.dmg ?? 1.0) : 1.0; }
  blockingAllowed(now) { const e = this.active(now); return e ? (e.block ?? true) : true; }
  label(now) { const e = this.active(now); return e ? e.label : null; }
}
