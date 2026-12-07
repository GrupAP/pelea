// feel.js — port de feel.py: hit-stop, sacudida/empuje de cámara, freeze. PURO
// y determinista (sale de 'now').
import { CONFIG as C } from "../data.js";

// round() de Python redondea .5 al par; para offsets de cámara da igual pero
// se replica para que los tests dorados coincidan exactamente.
export function pyRound(x) {
  const r = Math.round(x);
  const v = Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
  return v + 0;   // sin -0
}

export class Feel {
  constructor() { this.reset(); }
  reset() {
    this.hitstopUntil = -1e9;
    this.freezeUntil = -1e9;
    this.shakeMag = 0.0;
    this._impulses = [];
  }
  hit(now, direction = [1.0, 0.0], heavy = false) {
    const ms = heavy ? C.HEAVY_HITSTOP_MS : C.HITSTOP_MS;
    this.hitstopUntil = Math.max(this.hitstopUntil, now + ms / 1000.0);
    this.shakeMag = Math.max(this.shakeMag, heavy ? C.SHAKE_HEAVY : C.SHAKE_HIT);
    const push = C.CAM_PUSH * (heavy ? 1.6 : 1.0);
    const mag = Math.hypot(direction[0], direction[1]) || 1.0;
    this._impulses.push({ vx: direction[0] / mag * push, vy: direction[1] / mag * push,
                          born: now, life: 0.18 });
  }
  freeze(now, secs) { this.freezeUntil = Math.max(this.freezeUntil, now + secs); }
  hitstopped(now) { return now < this.hitstopUntil; }
  frozen(now) { return now < this.freezeUntil; }
  timeScale(now) { return this.hitstopped(now) || this.frozen(now) ? 0.0 : 1.0; }
  cameraOffset(now) {
    let ox = 0.0, oy = 0.0;
    for (const im of this._impulses) {
      const k = 1.0 - (now - im.born) / im.life;
      if (k > 0) { ox += im.vx * k; oy += im.vy * k; }
    }
    if (this.shakeMag > 0.2) {
      ox += Math.sin(now * 97.0) * this.shakeMag;
      oy += Math.cos(now * 89.0) * this.shakeMag * 0.6;
    }
    return [pyRound(ox), pyRound(oy)];
  }
  update(dt, now) {
    if (dt > 0) this.shakeMag *= Math.exp(-C.SHAKE_DECAY * dt);
    if (this.shakeMag < 0.05) this.shakeMag = 0.0;
    this._impulses = this._impulses.filter((im) => now - im.born < im.life);
  }
}
