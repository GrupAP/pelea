// bot.js — la CPU: decide como un jugador (acercarse, golpear, cubrirse,
// soltar el especial) y lo ejecuta moviendo un títere. Sus golpes pasan por
// el detector de gestos y la colisión reales: la CPU no hace trampa.
export const LEVELS = {
  facil: { react: 0.55, aggro: 0.35, guard: 0.15, heavy: 0.1 },
  normal: { react: 0.32, aggro: 0.6, guard: 0.3, heavy: 0.25 },
  dificil: { react: 0.18, aggro: 0.85, guard: 0.45, heavy: 0.4 },
};

export class BotBrain {
  constructor(puppet, level = "normal", seed = 1) {
    this.p = puppet;
    this.L = LEVELS[level] || LEVELS.normal;
    this.next = 0;
    this.guardUntil = 0;
    this.s = seed >>> 0 || 1;
    this.lastOppHp = null;
  }
  rnd() { this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0; return this.s / 4294967296; }

  /** Dirección para alejarse del rival; acorralado (o encimados) sale hacia el centro. */
  away(g, d) {
    const dir = d === 0 ? 0 : -Math.sign(d);
    const x = g.myXf;
    if (dir === 0 || (dir > 0 && x > 0.85) || (dir < 0 && x < 0.15)) return x > 0.5 ? -1 : 1;
    return dir;
  }

  /** g: el Game de la CPU (su propio punto de vista). */
  update(g, now) {
    const p = this.p;
    if (g.phase !== "FIGHT") { p.setMove(0); p.setGuard(false); return; }
    const d = g.oppXf - g.myXf;                 // >0: el rival está a mi derecha
    const dist = Math.abs(d);
    const want = 0.17;                          // distancia de golpe
    // reaccionar a golpes recibidos: cubrirse un rato
    if (this.lastOppHp !== null && g.me.hp < this.lastOppHp - 0.5 && this.rnd() < this.L.guard) {
      this.guardUntil = now + 0.5 + this.rnd() * 0.6;
    }
    this.lastOppHp = g.me.hp;
    p.setGuard(now < this.guardUntil);
    if (now < this.next) return;
    this.next = now + this.L.react * (0.6 + this.rnd() * 0.8);
    if (now < this.guardUntil) { p.setMove(0); return; }

    if (g.me.superReady && g.sel && this.rnd() < 0.7) { p.special(now); return; }
    if (dist > want + 0.04) { p.setMove(Math.sign(d) * (0.6 + this.rnd() * 0.4)); return; }
    if (dist < want - 0.07) { p.setMove(this.away(g, d) * 0.5); return; }
    p.setMove(0);
    const r = this.rnd();
    if (r < this.L.aggro) {
      const heavy = this.rnd() < this.L.heavy;
      if (this.rnd() < 0.7) p.punch(this.rnd() < 0.6 ? "R" : "L", heavy, now);
      else p.kick("R", heavy, now);
    } else if (r < this.L.aggro + 0.15) {
      p.setMove(this.away(g, d) * 0.8);        // retroceder un paso
    } else if (this.rnd() < this.L.guard) {
      this.guardUntil = now + 0.4 + this.rnd() * 0.5;
    }
  }
}
