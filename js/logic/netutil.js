// netutil.js — helpers PUROS de red (port de net.py): InterpBuffer y EventDedup.
import { CONFIG as C } from "../data.js";

export class InterpBuffer {
  constructor(maxlen = C.POS_BUFFER, delayMs = C.INTERP_DELAY_MS) {
    this.delay = delayMs / 1000.0; this.maxlen = maxlen; this._s = [];
  }
  push(value, t) {
    this._s.push([t, +value]);
    if (this._s.length > this.maxlen) this._s.shift();
  }
  sample(now) {
    const s = this._s;
    if (!s.length) return null;
    const rt = now - this.delay;
    if (rt <= s[0][0]) return s[0][1];
    if (rt >= s[s.length - 1][0]) return s[s.length - 1][1];
    for (let i = 0; i < s.length - 1; i++) {
      const [t0, v0] = s[i], [t1, v1] = s[i + 1];
      if (t0 <= rt && rt <= t1) {
        const a = t1 > t0 ? (rt - t0) / (t1 - t0) : 0.0;
        return v0 + (v1 - v0) * a;
      }
    }
    return s[s.length - 1][1];
  }
  latest() { return this._s.length ? this._s[this._s.length - 1][1] : null; }
  get length() { return this._s.length; }
}

export class EventDedup {
  constructor(maxseen = 256) { this.maxseen = maxseen; this._seen = new Set(); this._order = []; }
  check(key) {
    const k = Array.isArray(key) ? key.join("|") : String(key);
    if (this._seen.has(k)) return false;
    this._seen.add(k); this._order.push(k);
    while (this._order.length > this.maxseen) this._seen.delete(this._order.shift());
    return true;
  }
}

/** Calidad de conexión (port de lobby.conn_quality): [label, color, barras]. */
export function connQuality(connected, rtt, players) {
  if (connected === null || connected === undefined) return ["LISTO PARA CONECTAR", C.ELECTRIC, 0];
  if (!connected) return ["SIN CONEXION", C.BAD, 0];
  if (players < 2) return ["ESPERANDO RIVAL", C.MUTED, 1];
  if (rtt === null || rtt === undefined) return ["MIDIENDO...", C.MUTED, 1];
  if (rtt < C.CONN_RTT_GOOD) return ["EXCELENTE", C.GOOD, 4];
  if (rtt < C.CONN_RTT_OK) return ["BUENA", C.GOOD, 3];
  if (rtt < C.CONN_RTT_OK * 2) return ["REGULAR", C.WARN, 2];
  return ["MALA", C.BAD, 1];
}
