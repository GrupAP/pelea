// match.js — port de match.py: mejor de N, timer, resolución, estadísticas. PURO.
import { CONFIG as C } from "../data.js";

export class Stats {
  constructor() {
    this.hits = 0; this.dmg = 0.0; this.max_combo = 0; this.perfects = 0;
    this.counters = 0; this.supers = 0; this.blocks = 0;
  }
  asDict() {
    return { hits: this.hits, dmg: Math.round(this.dmg), max_combo: this.max_combo,
             perfects: this.perfects, counters: this.counters, supers: this.supers,
             blocks: this.blocks };
  }
}

export class Match {
  constructor(mode = "NORMAL") {
    this.mode = mode in C.PARTY_MODES ? mode : "NORMAL";
    const cfg = C.PARTY_MODES[this.mode];
    this.roundSecs = cfg.round_secs;
    this._modeDmg = cfg.dmg;
    this._modeEnergy = cfg.energy;
    this.roundNo = 1;
    this.wins = { me: 0, opp: 0 };
    this.roundResults = [];
    this.roundStart = 0.0;
    this.finished = false;
    this.winner = null;
    this.stats = { me: new Stats(), opp: new Stats() };
  }
  modeDmg() { return this._modeDmg; }
  modeEnergy() { return this._modeEnergy; }
  startRound(now) { this.roundStart = now; }
  timeLeft(now) { return Math.max(0.0, this.roundSecs - (now - this.roundStart)); }
  roundOver(now, myHp, oppHp) { return myHp <= 0 || oppHp <= 0 || this.timeLeft(now) <= 0; }

  resolveRound(now, myHp, oppHp) {
    let res;
    if (myHp <= 0 && oppHp <= 0) res = "draw";
    else if (oppHp <= 0) res = "me";
    else if (myHp <= 0) res = "opp";
    else res = myHp > oppHp ? "me" : oppHp > myHp ? "opp" : "draw";
    this.roundResults.push(res);
    if (res === "me" || res === "opp") this.wins[res] += 1;
    const decided = this.wins.me >= C.ROUNDS_TO_WIN || this.wins.opp >= C.ROUNDS_TO_WIN;
    if (decided || this.roundNo >= C.MAX_ROUNDS) {
      this.finished = true;
      this.winner = this.wins.me > this.wins.opp ? "me" : this.wins.opp > this.wins.me ? "opp" : "draw";
    } else {
      this.roundNo += 1;
    }
    return res;
  }

  record(side, { hit = false, dmg = 0.0, combo = 0, perfect = false, counter = false,
                 super_ = false, block = false } = {}) {
    const s = this.stats[side];
    if (hit) s.hits += 1;
    s.dmg += dmg;
    s.max_combo = Math.max(s.max_combo, combo);
    if (perfect) s.perfects += 1;
    if (counter) s.counters += 1;
    if (super_) s.supers += 1;
    if (block) s.blocks += 1;
  }

  summary() {
    return { mode: this.mode, winner: this.winner, wins: { ...this.wins },
             rounds: [...this.roundResults],
             stats: { me: this.stats.me.asDict(), opp: this.stats.opp.asDict() } };
  }
}
