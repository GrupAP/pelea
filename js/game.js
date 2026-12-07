// game.js — máquina de estados de la partida (port de client.Game, SIN
// dibujo). La misma clase corre para ti y para la CPU (en modo "auto"), y
// habla el protocolo del relay: pos / hit / sel / flow / ready / rematch.
import { CONFIG as C } from "./data.js";
import { ActionDetector } from "./logic/gestures.js";
import * as combat from "./logic/combat.js";
import * as specials from "./logic/specials.js";
import { Match } from "./logic/match.js";
import { Feel } from "./logic/feel.js";
import { Party } from "./logic/party.js";
import { InterpBuffer, EventDedup, connQuality } from "./logic/netutil.js";
import * as flow from "./logic/flow.js";

export const PH = {
  BOOT: "BOOT", TITLE: "TITLE", HOST: "HOST", JOIN: "JOIN", HELP: "HELP",
  WAIT: "WAIT", MODE_SEL: "MODE_SEL", AVATAR_SEL: "AVATAR_SEL", ARENA_SEL: "ARENA_SEL",
  READY: "READY", VS: "VS", COUNTDOWN: "COUNTDOWN", FIGHT: "FIGHT", REPLAY: "REPLAY",
  ROUND_END: "ROUND_END", MATCH_END: "MATCH_END",
};
const LOCAL = new Set([PH.BOOT, PH.TITLE, PH.HOST, PH.JOIN, PH.HELP]);
export const MATCH_PHASES = new Set([PH.VS, PH.READY, PH.COUNTDOWN, PH.FIGHT, PH.REPLAY, PH.ROUND_END]);
// la selección se confirma sola al agotarse el tiempo (arcade): nadie se
// queda esperando a que el otro encuentre la tecla
export const SEL_SECS = { MODE_SEL: 8, AVATAR_SEL: 20, ARENA_SEL: 8 };
const RELIABLE = new Set(["hit", "reset", "rematch", "ready", "sel", "flow"]);

const dirOf = (from, to) => [to >= from ? 1 : -1, 0];

function validHead(fr) {
  if (!Array.isArray(fr) || fr.length !== 3 || !fr.every((v) => typeof v === "number" && v >= 0 && v <= 1)) return null;
  return combat.mirrorHead(fr);
}

export class Game {
  constructor({ name = "TU", mode = "NORMAL", party = false, sfx = () => {}, auto = false } = {}) {
    this.myName = (name || "TU").slice(0, 12);
    this.oppName = "RIVAL";
    this.mode = mode;
    this.partyOn = party;
    this.sfx = sfx;
    this.auto = auto;
    this.net = null;
    this.room = "";
    this.actions = new ActionDetector();
    this.me = new combat.Fighter();
    this.match = new Match(mode);
    this.feel = new Feel();
    this.party = new Party(party);
    this.phase = PH.BOOT;
    this.phaseStart = 0;
    this.sel = new flow.Seleccion(true);
    this.training = false;
    this.quitPrompt = false;
    this._pasoOkAt = null;
    this._lastResync = 0;
    // propio
    this.myXf = 0.3; this.myCut = null; this.myCutWH = null; this.myLms = null;
    this.myCrop = null; this.myFrameWH = [1, 1]; this.myHb = null; this.myHd = null;
    this.myVideo = null; this._sentVideo = null;
    this.blocking = false;
    this.calib = [false, "No te veo: ponte frente a la cámara", 0];
    this.checklist = { moved: false, punched: false, blocked: false };
    this.startXf = null;
    this.lastAttacks = [];
    this.lastGuard = {};
    this._resetOpp();
    // flujo
    this.meReady = false; this.oppReady = false;
    this.countdownStart = 0; this.lastCount = null;
    this.roundResult = null; this.koAt = 0;
    this.sparks = []; this.floaters = []; this.banners = [];
    this.conn = ["", C.MUTED, 0];
    this.rtt = null; this.lastPing = 0; this.lastSend = 0; this.lastVideoSend = 0;
    this.notice = null;
    this.events = [];          // eventos para la capa de presentación (replay, vibración…)
    this.stats = { hitsSent: 0, hitsTaken: 0 };
  }

  _resetOpp() {
    this.dedup = new EventDedup();
    this.oppInterp = new InterpBuffer();
    this.oppXf = 0.7; this.oppHp = C.MAX_HP; this.oppPending = 0; this.oppEnergy = 0;
    this.oppBlock = false; this.oppSuper = false; this.oppHb = null; this.oppHd = null;
    this.oppStatus = []; this.oppCut = null; this.oppCutWH = null; this.oppLastSeen = -1e9;
  }

  addBanner(text, color, now, subtitle = null, life = 1.1) {
    this.banners.push({ text, color, born: now, life, subtitle });
    this.banners = this.banners.slice(-2);
  }

  go(phase, now) {
    this.phase = phase; this.phaseStart = now; this._pasoOkAt = null; this.quitPrompt = false;
  }

  beginMatch(now) {
    this.meReady = this.oppReady = false;
    this.mode = this.sel.mode;
    this.go(PH.READY, now);
  }
  startCountdown(now) {
    this.me.reset();
    this.oppHp = C.MAX_HP; this.oppPending = 0;
    this.countdownStart = now; this.lastCount = null;
    this.go(PH.COUNTDOWN, now);
  }
  startRound(now) {
    this.match.startRound(now);
    this.events.push({ type: "round_start" });
    this.go(PH.FIGHT, now);
  }
  rematch(now) {
    this.match = new Match(this.mode);
    this.party = new Party(this.partyOn);
    this.me.reset();
    this.oppHp = C.MAX_HP;
    this.net?.sendEvent({ type: "rematch" });
    this.beginMatch(now);
  }

  // ---------------- selección ----------------
  startSelection(now) {
    this.match = new Match(this.sel.mode);
    this.gotoSel(PH.MODE_SEL, now);
  }
  gotoSel(fase, now) {
    if (flow.PASOS.includes(fase)) this.sel.entrar(fase);
    this._sendSelState();
    if (fase === PH.READY) this.beginMatch(now);
    else this.go(fase, now);
  }
  _sendSelState() { if (this.net) for (const ev of this.sel.eventosEstado()) this.net.sendEvent(ev); }
  selInput(what, delta) {
    const ev = this.sel.mover(what, delta);
    if (ev) { this.sfx("menu"); this.net?.sendEvent(ev); }
    return ev;
  }
  selPick(what, id) {
    const ev = this.sel.elegir(what, id);
    if (ev) { this.sfx("menu"); this.net?.sendEvent(ev); }
    return ev;
  }
  selConfirm(what) {
    const ev = this.sel.confirmar(what);
    if (ev) { this.sfx("select"); this.net?.sendEvent(ev); }
    else this.sfx("denied");
    return ev;
  }
  setReady(now) {
    if (this.phase !== PH.READY || this.meReady) return;
    this.meReady = true;
    this.sfx("select");
    this.net?.sendEvent({ type: "ready", ready: true });
  }

  attachNet(net, room, now) {
    if (this.net) this.net.stop();
    this.net = net;
    this.room = room;
    this._resetOpp();
    this.meReady = this.oppReady = false;
    this.rtt = null;
    this.notice = null;
    this.sel = new flow.Seleccion(false);
    if (this.mode in C.PARTY_MODES) this.sel.mode = this.mode;
    this.go(PH.WAIT, now);
  }
  /** El relay nos dio una sesión NUEVA (se reinició o venció la gracia): los
   *  roles pueden haber cambiado, así que la pelea en curso ya no vale. Se
   *  vuelve a esperar con estado limpio y la selección arranca de nuevo con
   *  los roles nuevos, igual en ambos lados (también en el .exe). */
  sessionLost(now) {
    this._resetOpp();
    this.meReady = this.oppReady = false;
    this.rtt = null;
    this.sel = new flow.Seleccion(false);
    if (this.mode in C.PARTY_MODES) this.sel.mode = this.mode;
    this.go(PH.WAIT, now);
  }
  leave(now, dest = PH.TITLE) {
    if (this.net) this.net.stop();
    this.net = null;
    this._resetOpp();
    this.training = false;
    this.go(dest, now);
  }

  // ---------------- entrada local ----------------
  /** res: {t, lms, crop, frameWH, built:{cut}} de Vision.take() o Puppet.step() */
  feedLocal(res, now) {
    let attacks = [], guard = {};
    if (res && res.lms) [attacks, guard] = this.actions.update(res.lms, res.t);
    this.lastAttacks = attacks; this.lastGuard = guard;
    if (res && res.lms) {
      this.myLms = res.lms;
      this.myXf = combat.bodyXFrac(res.lms);
      this.myCrop = res.crop; this.myFrameWH = res.frameWH;
      if (res.crop) {
        this.myHb = combat.coreBoxFracs(res.lms, res.crop, res.frameWH);
        this.myHd = combat.headFracs(res.lms, res.crop, res.frameWH);
      }
    }
    if (res && res.built && res.crop) {
      this.myCut = res.built.cut;
      this.myCutWH = [res.crop[2] - res.crop[0], res.crop[3] - res.crop[1]];
    }
    const blockAllowed = this.party.blockingAllowed(now) && !this.me.hasStatus(specials.GUARD_BREAK, now);
    this.blocking = !!guard.blocking && blockAllowed;
    this.me.setBlocking(this.blocking, now);

    if (guard.parry && this.phase === PH.FIGHT) {
      this.me.parryUntil = now + C.COUNTER_WINDOW;
      this.me.addEnergy(C.ENERGY_ON_PARRY);
      this.addBanner("PARRY", C.WHITE, now, null, 0.7);
      this.sfx("parry");
    }
    if (this.phase === PH.FIGHT) this._combat(attacks, guard, now);
    if (this.phase === PH.READY && guard.super) this.setReady(now);   // listo levantando los brazos

    if (res && res.lms) {
      if (this.startXf === null) this.startXf = this.myXf;
      if (Math.abs(this.myXf - this.startXf) > 0.08) this.checklist.moved = true;
      if (attacks.length) this.checklist.punched = true;
      if (guard.blocking) this.checklist.blocked = true;
      const span = Math.abs(res.lms[28].y - res.lms[0].y);
      this.calib = span < 0.4 ? [false, "Aléjate o inclina la cámara: que se vean tus pies", Math.max(0.1, (span / 0.4) * 0.6)]
        : span > 0.98 ? [false, "Aléjate un poco", 0.6] : [true, "¡Cuerpo detectado!", 1];
    } else if (res) {
      this.calib = [false, "No te veo: ponte frente a la cámara", 0];
    }
    this.maybeSend(now);
  }

  _combat(attacks, guard, now) {
    if (this.me.hasStatus(specials.STUN, now)) return;
    const pts = this.myLms && this.myCrop ? combat.limbPoints(this.myLms, this.myCrop, this.myFrameWH, this.myXf) : {};
    const ohb = combat.opponentHurtbox(this.oppCutWH, this.oppXf, this.oppHb);
    const dmgMult = this.match.modeDmg() * this.party.dmgMult(now);
    for (const h of combat.strikeHits(attacks, pts, ohb)) {
      const comboN = this.me.registerLanded(now);
      const counter = this.me.consumeCounter(now) || this.me.hasStatus(specials.EMPOWER, now);
      const dmg = combat.outgoingDamage(h.move, h.heavy, this.me.comboMult(), counter, dmgMult);
      this.net?.sendEvent({ type: "hit", move: h.move, dmg, heavy: h.heavy, counter });
      this.stats.hitsSent++;
      this.sparks.push({ x: h.point[0], y: h.point[1], born: now, until: now + C.HITSPARK_SECS,
                         big: h.heavy || counter, color: C.SPARK });
      this.feel.hit(now, dirOf(this.myXf, this.oppXf), h.heavy || counter);
      this.match.record("me", { hit: true, dmg, combo: comboN, counter, super_: h.move === "SUPER" });
      this.events.push({ type: "landed", heavy: h.heavy || counter });
      if (counter) { this.addBanner("COUNTER!", C.RED, now, "+50% DAÑO"); this.sfx("counter"); }
      else if (h.heavy) { this.addBanner("HEAVY HIT", C.ELECTRIC, now); this.sfx("heavy"); }
      else this.sfx("hit");
    }
    if (guard.super && this.me.superReady && specials.inReach(this.sel.myAvatar, this.myXf, this.oppXf)) {
      this._castSpecial(dmgMult, now);
    }
  }

  _castSpecial(dmgMult, now) {
    const cid = this.sel.myAvatar;
    const sp = specials.get(cid);
    specials.cast(cid, this.me, now);
    const dmg = specials.damage(cid, dmgMult);
    this.net?.sendEvent({ type: "hit", move: "SUPER", special: cid, dmg, heavy: true, counter: false });
    this.addBanner(sp ? sp.name : "SUPER!", C.ELECTRIC, now, sp ? sp.desc.toUpperCase() : null);
    this.feel.hit(now, dirOf(this.myXf, this.oppXf), true);
    this.match.record("me", { hit: true, dmg, super_: true });
    this.events.push({ type: "special", side: "me" });
    this.sfx("super");
  }

  maybeSend(now) {
    if (!this.net || now - this.lastSend < 1 / C.SEND_FPS) return;
    this.lastSend = now;
    if (this.myVideo && this.myVideo !== this._sentVideo && now - this.lastVideoSend >= 1 / C.VIDEO_FPS) {
      this.net.sendVideo(this.myVideo);
      this._sentVideo = this.myVideo;
      this.lastVideoSend = now;
    }
    this.net.sendEvent({
      type: "pos", x: this.myXf, block: this.blocking, hp: this.me.hpInt,
      pend: Math.round(this.me.pending * 10) / 10, energy: Math.round(this.me.energy),
      hb: this.myHb, hd: this.myHd, sup: this.me.superReady, st: this.me.activeStatuses(now),
      nm: this.myName,
    });
    if (now - this.lastPing >= C.PING_EVERY) {
      this.lastPing = now;
      this.net.sendEvent({ type: "ping", pt: Math.floor(now * 1000) });
    }
  }

  // ---------------- red entrante ----------------
  pollNet(now) {
    if (!this.net) return;
    for (const ev of this.net.pollEvents()) {
      const t = ev.type;
      if (ev.seq !== undefined && RELIABLE.has(t) && !this.dedup.check([this.net.role, t, ev.seq])) continue;
      if (t === "sel") this.sel.aplicar(ev);
      else if (t === "welcome") {
        // el 1er welcome de una conexión no cuenta: solo una sesión NUEVA
        // en una conexión que ya tenía una (relay reiniciado) invalida la pelea
        if (this._welcomedNet === this.net && ev.resumed === false && !LOCAL.has(this.phase) && this.phase !== PH.WAIT) {
          this.sessionLost(now);
        }
        this._welcomedNet = this.net;
      } else if (t === "flow") {
        const dest = flow.flowValido(ev);
        if (dest && !this.sel.autoridad && [PH.MODE_SEL, PH.AVATAR_SEL, PH.ARENA_SEL, PH.WAIT, PH.READY].includes(this.phase)) {
          this.gotoSel(dest, now);
        }
      } else if (t === "pos") {
        this.oppInterp.push(typeof ev.x === "number" ? combat.espejoX(ev.x) : this.oppXf, now);
        this.oppBlock = !!ev.block;
        if (typeof ev.hp === "number") this.oppHp = Math.trunc(ev.hp);
        this.oppPending = +ev.pend || 0;
        this.oppEnergy = +ev.energy || 0;
        this.oppSuper = !!ev.sup;
        if ("hb" in ev) this.oppHb = Array.isArray(ev.hb) && ev.hb.length === 4 ? combat.espejoFracs(ev.hb) : null;
        this.oppHd = validHead(ev.hd);
        this.oppStatus = specials.cleanStatuses(ev.st);
        if (typeof ev.nm === "string") this.oppName = ev.nm.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 12).trim() || this.oppName;
        this.oppLastSeen = now;
      } else if (t === "hit" && this.phase === PH.FIGHT) this._takeHit(ev, now);
      else if (t === "ready") this.oppReady = ev.ready !== false;
      else if (t === "rematch") {
        this.match = new Match(this.mode);
        this.me.reset();
        this.beginMatch(now);
      } else if (t === "pong") this.rtt = Math.max(0, Math.floor(now * 1000) - Math.floor(ev.pt ?? now * 1000));
      else if (t === "error") {
        const msg = String(ev.msg || "error de sala").toUpperCase();
        this.leave(now, this.training ? PH.TITLE : PH.HOST);
        this.notice = msg;
        this.events.push({ type: "room_error", msg });
      } else if (t === "_status") {
        if (!ev.connected) this.rtt = null;
        else this._sendSelState();
      }
    }
    const vid = this.net.takeLatestVideo();
    if (vid) { this.oppCut = vid; this.oppCutWH = [vid.width, vid.height]; }
  }

  _takeHit(ev, now) {
    const move = typeof ev.move === "string" ? ev.move : "PUNCH";
    let blocking = this.blocking;
    let sp = null;
    if (!this.me.hasStatus(specials.INVULNERABLE, now)) {
      sp = specials.receive(ev.special, this.me, now);
      if (sp && sp.unblockable) blocking = false;
    }
    const dmg = Math.max(0, Math.min(200, +ev.dmg || 0));   // un par no puede mandar daño absurdo
    const r = this.me.takeHit(dmg, now, blocking, move);
    if (r.dodged) { this.addBanner("ESQUIVA", C.WHITE, now, null, 0.7); return; }
    this.stats.hitsTaken++;
    if (sp) this.addBanner(sp.name, C.RED, now, sp.desc.toUpperCase());
    const heavy = !!ev.heavy || r.applied >= C.HEAVY_DMG;
    this.floaters.push({ x: C.SCENE_W * this.myXf, y: C.FLOOR_Y - C.FIGHTER_H, until: now + C.FLOATER_SECS,
                         life: C.FLOATER_SECS, text: r.perfect ? "0" : `-${Math.round(r.applied)}`,
                         color: r.perfect ? C.WHITE : C.RED, size: r.perfect ? 24 : 40 });
    this.feel.hit(now, dirOf(this.oppXf, this.myXf), heavy);
    this.match.record("opp", { hit: true, dmg: r.applied, perfect: r.perfect, block: r.blocked });
    this.events.push({ type: "took", heavy, blocked: r.blocked || r.perfect });
    if (r.perfect) { this.addBanner("PERFECT BLOCK", C.WHITE, now, "COUNTER LISTO"); this.sfx("perfect"); }
    else if (r.blocked) this.sfx("block");
    else this.sfx(heavy ? "heavy" : "hit");
  }

  // ---------------- avance ----------------
  advance(now, dt) {
    this.me.update(dt);
    this.feel.update(dt, now);
    const s = this.oppInterp.sample(now);
    if (s !== null) this.oppXf = s;
    this.sparks = this.sparks.filter((s2) => s2.until > now);
    this.floaters = this.floaters.filter((f) => f.until > now);
    this.banners = this.banners.filter((b) => now - b.born < b.life);
    const players = this.net ? this.net.players : 0;
    const connected = !!(this.net && this.net.connected);
    this.conn = connQuality(this.net ? this.net.connected : null, this.rtt, players);
    if (this.net && this.net.role) this.sel.autoridad = this.net.role === "P1";

    if (!LOCAL.has(this.phase) && this.net && players < 2 && connected && this.phase !== PH.WAIT) {
      this.go(PH.WAIT, now);
    }
    if (this.auto) this._autopilot(now);
    const conRival = !!this.net && players >= 2;
    const p = this.phase;
    if (p === PH.WAIT && players >= 2) this.startSelection(now);
    else if (p === PH.MODE_SEL || p === PH.AVATAR_SEL || p === PH.ARENA_SEL) this._advanceSelection(now, conRival);
    else if (p === PH.VS && now - this.phaseStart >= C.VS_SECS) this.startCountdown(now);
    else if (p === PH.READY) {
      if ((this.meReady && this.oppReady) || (!this.net && players < 2)) {
        this.sfx("start");
        this.go(PH.VS, now);
      }
    } else if (p === PH.COUNTDOWN) {
      const el = now - this.countdownStart;
      this._countdownAudio(el);
      if (el >= C.COUNTDOWN_SECS + C.FIGHT_BANNER_SECS) this.startRound(now);
    } else if (p === PH.FIGHT) {
      const ev = this.party.maybeTrigger(now);
      if (ev) {
        this.addBanner(ev.label, C.ELECTRIC, now, null, 1.4);
        if (ev.energy_full) this.me.energy = C.ENERGY_MAX;
      }
      if (this.match.roundOver(now, this.me.hp, this.oppHp)) this._endRound(now);
    } else if (p === PH.REPLAY) {
      if (now - this.phaseStart >= (this.replayDuration ?? 0)) this.go(PH.ROUND_END, now);
    } else if (p === PH.ROUND_END && now - this.phaseStart >= C.INTER_ROUND_SECS) {
      if (this.match.finished) {
        this.go(PH.MATCH_END, now);
        this.sfx(this.match.winner === "me" ? "win" : this.match.winner === "opp" ? "lose" : "round");
        this.events.push({ type: "match_end", winner: this.match.winner });
      } else this.startCountdown(now);
    }
  }

  _autopilot(now) {
    const p = this.phase;
    if (p === PH.MODE_SEL && this.sel.autoridad && !this.sel.modeOk && now - this.phaseStart > 0.8) this.selConfirm("mode");
    else if (p === PH.AVATAR_SEL && !this.sel.myAvOk && now - this.phaseStart > 1.2) {
      if (this.autoAvatar) this.selPick("avatar", this.autoAvatar);
      this.selConfirm("avatar");
    } else if (p === PH.ARENA_SEL && this.sel.autoridad && !this.sel.arenaOk && now - this.phaseStart > 0.8) this.selConfirm("arena");
    else if (p === PH.READY && !this.meReady && now - this.phaseStart > 0.6) this.setReady(now);
    else if (p === PH.MATCH_END && now - this.phaseStart > 6 && this.autoRematch) this.rematch(now);
  }

  selTimeLeft(now) {
    const s = SEL_SECS[this.phase];
    return s ? Math.max(0, s - (now - this.phaseStart)) : null;
  }

  _advanceSelection(now, conRival) {
    // tiempo agotado: se confirma lo que esté bajo el cursor
    const left = this.selTimeLeft(now);
    if (left !== null && left <= 0) {
      if (this.phase === PH.MODE_SEL && this.sel.autoridad && !this.sel.modeOk) this.selConfirm("mode");
      if (this.phase === PH.AVATAR_SEL && !this.sel.myAvOk) this.selConfirm("avatar");
      if (this.phase === PH.ARENA_SEL && this.sel.autoridad && !this.sel.arenaOk) this.selConfirm("arena");
    }
    if (!this.sel.pasoListo(this.phase, conRival)) { this._pasoOkAt = null; return; }
    if (this._pasoOkAt === null) this._pasoOkAt = now;
    if (!this.sel.autoridad || now - this._pasoOkAt < 0.55) return;
    const dest = flow.pasoSiguiente(this.phase);
    if (dest) {
      this.net?.sendEvent(flow.flowEvent(dest));
      this.gotoSel(dest, now);
    }
  }

  _countdownAudio(el) {
    if (el < C.COUNTDOWN_SECS) {
      const txt = String(C.COUNTDOWN_SECS - Math.floor(el));
      if (txt !== this.lastCount) { this.sfx("count"); this.lastCount = txt; }
    } else if (this.lastCount !== "FIGHT!") { this.sfx("fight"); this.lastCount = "FIGHT!"; }
  }

  _endRound(now) {
    const ko = this.me.hp <= 0 || this.oppHp <= 0;
    this.roundResult = this.match.resolveRound(now, this.me.hp, this.oppHp);
    this.events.push({ type: "round_end", ko, result: this.roundResult });
    if (ko) {
      this.sfx("ko");
      this.koAt = now;
      this.go(PH.REPLAY, now);
    } else {
      this.sfx("round");
      this.go(PH.ROUND_END, now);
    }
  }
}
