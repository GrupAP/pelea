// main.js — orquestador del cliente web: bucle, entrada (cuerpo / teclado /
// táctil), flujos (invitar, unirse por link, pelea rápida, CPU), red,
// render, replay y clip. La lógica de pelea vive en game.js y logic/.
import { CONFIG as C, ARENAS, AVATARES, AVATAR_IDS } from "./data.js";
import { W, H, UI, IMG, fill, text, note, loadFonts, preloadSteps, rgb } from "./gfx.js";
import * as audio from "./audio.js";
import { Game, PH, MATCH_PHASES } from "./game.js";
import { NetClient, LoopbackHub, roomUrl } from "./net.js";
import { decodePaj } from "./paj.js";
import { Vision } from "./vision.js";
import { Puppet } from "./puppet.js";
import { BotBrain } from "./bot.js";
import { encodeCut } from "./cutout.js";
import * as scene from "./scene.js";
import * as hud from "./hud.js";
import * as S from "./screens.js";
import { ReplayBuffer, ReplayPlayer, recordClip } from "./replay.js";
import * as combat from "./logic/combat.js";
import * as specials from "./logic/specials.js";

// ------------------------------------------------------------------ opciones
const Q = new URLSearchParams(location.search);
const SERVER = Q.get("server") || C.DEFAULT_SERVER;
const SITE = location.origin + location.pathname;
const QUICK_ROOMS = 9;
const store = {
  get(k, d) { try { const v = localStorage.getItem("peleap." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("peleap." + k, JSON.stringify(v)); } catch {} },
};
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
const cleanCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
const MENU_PHASES = new Set(["TITLE", "HOST", "JOIN", "HELP", "MATCH_END"]);
const FUN_NAMES = ["RETADOR", "TIGRE", "COLOSO", "RAYO", "CONDOR", "PUMA", "VOLCAN", "TORO"];

// ------------------------------------------------------------------ lienzo
const view = document.getElementById("view");
const vctx = view.getContext("2d", { alpha: false });
view.width = W; view.height = H;
const sceneCv = document.createElement("canvas");
sceneCv.width = W; sceneCv.height = H;
const ctx = sceneCv.getContext("2d");
const ui = new UI();

function fit() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const k = Math.min(vw / W, vh / H);
  view.style.width = `${Math.floor(W * k)}px`;
  view.style.height = `${Math.floor(H * k)}px`;
  view.style.imageRendering = k >= 1.5 ? "pixelated" : "auto";
  document.body.classList.toggle("portrait", vh > vw * 1.1);
}
window.addEventListener("resize", fit);
fit();

// ------------------------------------------------------------------ estado
const app = {
  input: store.get("input", "body"),   // "body" (cámara) | "fingers" (teclado/táctil)
  name: store.get("name", FUN_NAMES[Math.floor(Math.random() * FUN_NAMES.length)]),
  sound: store.get("sound", true),
  // pantalla táctil: botones en pelea; con teclado/mouse no estorban
  touch: !!window.matchMedia?.("(pointer: coarse)").matches,
  sel: 0,
  notice: null, noticeUntil: 0,
  vision: null, visionState: "off",    // off | loading | ready | failed
  loading: null,                       // {label, sub, progress}
  puppet: new Puppet({ x: 0.42 }),
  keys: new Set(), held: new Set(),
  code: null, qr: null, copied: 0, quick: false, quickIdx: 1,
  pendingNet: null,                    // red de la sala mientras se espera (HOST)
  bot: null,                           // {game, puppet, brain, hub}
  replay: new ReplayBuffer(), replayPlayer: null, lastKO: null,
  clipLabel: null, debug: Q.get("debug") === "1",
  wake: null, boot: null, fps: 0,
  auto: Q.get("auto") === "1",          // pruebas: confirma solo
  autoplay: Q.get("autoplay"),         // pruebas: tu lado pelea solo (nivel CPU)
};
audio.setEnabled(app.sound);
if (Q.get("input") === "fingers" || Q.get("mock") === "1") app.input = "fingers";
if (Q.get("name")) app.name = Q.get("name").toUpperCase().slice(0, 12);

const game = new Game({ name: app.name, sfx: (k) => audio.play(k) });
game.auto = app.auto;
game.autoRematch = app.auto;
window.__peleap = { app, game, act, version: "web-1" };
let myBrain = app.autoplay ? new BotBrain(app.puppet, app.autoplay, 7) : null;

function notice(msg, secs = 3.5) { app.notice = msg; app.noticeUntil = performance.now() / 1000 + secs; }

// ------------------------------------------------------------------ cámara
async function ensureInput() {
  if (app.input !== "body") return true;
  if (app.visionState === "ready") return true;
  app.visionState = "loading";
  app.loading = { label: "ACTIVANDO CAMARA", sub: "Dale permiso a la cámara", progress: 0.1 };
  const v = app.vision || new Vision();
  app.vision = v;
  try {
    const cam = v.video ? Promise.resolve() : v.openCamera();
    const model = v.ready ? Promise.resolve() : v.loadModel((p) => {
      if (app.loading) app.loading = { label: "CARGANDO VISION", sub: "El modelo de pose corre en tu navegador", progress: 0.2 + p * 0.8 };
    });
    await cam;
    if (app.loading) app.loading.sub = "Cargando el modelo de pose…";
    await model;
    app.visionState = "ready";
    app.loading = null;
    return true;
  } catch (e) {
    console.warn("[cámara]", e);
    app.visionState = "failed";
    app.loading = null;
    app.input = "fingers";
    const denied = /denied|permission|notallowed/i.test(String(e?.name || e));
    notice(denied ? "SIN PERMISO DE CAMARA: JUEGAS CON DEDOS" : "SIN CAMARA: JUEGAS CON DEDOS", 5);
    return false;
  }
}

// ------------------------------------------------------------------ flujos
function now() { return performance.now() / 1000; }

function setHash(code) {
  history.replaceState(null, "", code ? `${location.pathname}${location.search}#${code}` : `${location.pathname}${location.search}`);
}

function makeNet(room) {
  const n = new NetClient(roomUrl(SERVER, room), (buf) => decodePaj(buf));
  return n.start();
}

async function qrFor(url) {
  try {
    const { default: qrcode } = await import("../vendor/qrcode.mjs");
    const q = qrcode(0, "M");
    q.addData(url);
    q.make();
    const n = q.getModuleCount();
    const c = document.createElement("canvas");
    c.width = c.height = n + 2;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, n + 2, n + 2);
    x.fillStyle = "#0d1224";
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect(k + 1, r + 1, 1, 1);
    return c;
  } catch (e) { console.warn("qr", e); return null; }
}

const inviteLink = () => `${SITE}#${app.code}`;

async function startHost(quick = false) {
  audio.unlock();
  stopBot();
  app.quick = quick;
  app.code = quick ? `PUBLICA${app.quickIdx}` : newCode();
  if (!quick) setHash(app.code);
  app.qr = quick ? null : await qrFor(inviteLink());
  app.sel = 0;
  game.leave(now(), PH.HOST);
  await ensureInput();
  openPending(app.code);
}

function openPending(code) {
  app.pendingNet?.stop();
  app.pendingNet = makeNet(code);
}

async function joinRoom(code) {
  audio.unlock();
  stopBot();
  app.code = code;
  app.quick = false;
  setHash(code);
  await ensureInput();
  attachToRoom(makeNet(code), code);
}

function attachToRoom(net, code) {
  stopBot();
  game.attachNet(net, code, now());
  game.myVideo = null;
  game.videoMode = "paj";
  wakeLock(true);
}

function startCpu(level = "normal") {
  audio.unlock();
  const hub = new LoopbackHub();
  const mine = hub.join();
  const botPeer = hub.join();
  const bg = new Game({ name: "CPU", auto: true });
  bg.autoAvatar = AVATAR_IDS[Math.floor(Math.random() * AVATAR_IDS.length)];
  bg.autoRematch = false;
  const bp = new Puppet({ x: 0.42, colors: { skin: "#a8714d", shirt: "#c74b32", pants: "#28243a", shoe: "#120f18" } });
  bg.attachNet(botPeer, "CPU", now());
  app.bot = { game: bg, puppet: bp, brain: new BotBrain(bp, level, 99), hub };
  game.attachNet(mine, "CPU", now());
  game.training = true;
  game.videoMode = "canvas";
  game.myVideo = null;
  wakeLock(true);
}

function stopBot() {
  if (!app.bot) return;
  app.bot.game.net?.stop();
  app.bot = null;
}

async function startCpuMatch() {
  app.pendingNet?.stop();
  app.pendingNet = null;
  setHash(null);
  await ensureInput();
  startCpu(Q.get("cpu") || "normal");
}

function leaveToTitle() {
  game.leave(now(), PH.TITLE);
  stopBot();
  app.pendingNet?.stop();
  app.pendingNet = null;
  app.sel = 0;
  setHash(null);
  wakeLock(false);
}

async function wakeLock(on) {
  try {
    if (on && !app.wake && navigator.wakeLock) app.wake = await navigator.wakeLock.request("screen");
    if (!on && app.wake) { await app.wake.release(); app.wake = null; }
  } catch {}
}

async function share() {
  const url = inviteLink();
  const data = { title: "PeleAP", text: `¡Te reto a pelear en PeleAP! Sala ${app.code}`, url };
  try {
    if (navigator.share) { await navigator.share(data); return; }
  } catch { return; }
  copy();
}

async function copy() {
  try { await navigator.clipboard.writeText(inviteLink()); app.copied = now() + 2; }
  catch { notice(inviteLink(), 8); }
}

// ------------------------------------------------------------------ acciones
async function act(a) {
  audio.unlock();
  const t = now();
  const p = game.phase;
  if (a === "host") return startHost(false);
  if (a === "quick") { app.quickIdx = 1; return startHost(true); }
  if (a === "cpu") return startCpuMatch();
  if (a === "help") { audio.play("select"); return game.go(PH.HELP, t); }
  if (a === "name") {
    const n = window.prompt("Tu nombre de peleador (máx. 12)", app.name);
    if (n && n.trim()) { app.name = n.trim().toUpperCase().slice(0, 12); game.myName = app.name; store.set("name", app.name); }
    return;
  }
  if (a === "input") {
    app.input = app.input === "body" ? "fingers" : "body";
    store.set("input", app.input);
    game.myCut = null; game.myLms = null; game.myCrop = null;
    audio.play("select");
    if (app.input === "body" && game.phase !== PH.TITLE && game.phase !== PH.JOIN) ensureInput();
    return;
  }
  if (a === "sound") { app.sound = !app.sound; audio.setEnabled(app.sound); store.set("sound", app.sound); audio.play("select"); return; }
  if (a === "enter") return joinRoom(app.code);
  if (a === "copy") return copy();
  if (a === "share") return share();
  if (a === "spar") return sparWhileWaiting();
  if (a === "back") {
    audio.play("back");
    if (p === PH.HELP) return game.go(PH.TITLE, t);
    return leaveToTitle();
  }
  if (a === "ready") return game.setReady(t);
  if (a === "pause") { if (MATCH_PHASES.has(p)) game.quitPrompt = true; return; }
  if (a === "rematch") { if (game.training && app.bot) app.bot.game.rematch(t); return game.rematch(t); }
  if (a === "clip") return makeClip();
  if (a === "quit:yes") return leaveToTitle();
  if (a === "quit:no") { game.quitPrompt = false; return; }
  if (a.startsWith("pick:")) {
    const [, what, id] = a.split(":");
    if (game.sel[what === "avatar" ? "myAvatar" : what] === id) return act(`confirm:${what}`);
    return game.selPick(what, id);
  }
  if (a.startsWith("confirm:")) return game.selConfirm(a.split(":")[1]);
}

// sparring mientras llega el amigo: la sala sigue abierta de fondo
function sparWhileWaiting() {
  audio.play("select");
  app.sparring = true;
  startCpu("facil");
}

// ------------------------------------------------------------------ teclado
const KEYMAP = {
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
  KeyJ: "punch", KeyU: "punchL", KeyK: "kick", KeyL: "heavy", KeyS: "guard", ArrowDown: "guard", KeyI: "special",
};
window.addEventListener("keydown", (e) => {
  audio.unlock();
  if (e.repeat) return;
  const t = now();
  const p = game.phase;
  if (e.code === "KeyD" && e.shiftKey) { app.debug = !app.debug; return; }
  if (e.code === "KeyF") { toggleFullscreen(); return; }
  if (KEYMAP[e.code] && (p === PH.FIGHT || p === PH.HOST || p === PH.COUNTDOWN)) {
    app.touch = false;                          // juega con teclado: fuera botones
    fingerPress(KEYMAP[e.code], true, t);
    e.preventDefault();
    return;
  }
  if (e.code === "Escape") {
    if (game.quitPrompt) { game.quitPrompt = false; return; }
    if (MATCH_PHASES.has(p)) { game.quitPrompt = true; return; }
    if (p === PH.TITLE) return;
    return act("back");
  }
  if (game.quitPrompt && (e.code === "Enter")) return act("quit:yes");
  // navegación de menús con flechas + Enter
  const menus = { TITLE: 7, HOST: 4, MATCH_END: 3 };
  if (menus[p]) {
    if (e.code === "ArrowDown" || e.code === "ArrowRight") { app.sel = (app.sel + 1) % menus[p]; audio.play("menu"); }
    if (e.code === "ArrowUp" || e.code === "ArrowLeft") { app.sel = (app.sel + menus[p] - 1) % menus[p]; audio.play("menu"); }
    if (e.code === "Enter" || e.code === "Space") {
      const z = ui.zones.find((zz) => zz.id === app.sel);
      if (z) act(z.action);
    }
    return;
  }
  if (p === PH.JOIN && (e.code === "Enter" || e.code === "Space")) return act("enter");
  if (p === PH.HELP && (e.code === "Enter" || e.code === "Space")) return act("back");
  const what = { MODE_SEL: "mode", AVATAR_SEL: "avatar", ARENA_SEL: "arena" }[p];
  if (what) {
    if (e.code === "ArrowLeft") game.selInput(what, -1);
    else if (e.code === "ArrowRight") game.selInput(what, 1);
    else if (e.code === "ArrowUp") game.selInput(what, what === "avatar" ? -6 : -1);
    else if (e.code === "ArrowDown") game.selInput(what, what === "avatar" ? 6 : 1);
    else if (e.code === "Enter" || e.code === "Space") game.selConfirm(what);
    return;
  }
  if (p === PH.READY && (e.code === "Space" || e.code === "Enter")) return game.setReady(t);
  if (p === PH.MATCH_END && e.code === "KeyR") return act("rematch");
});
window.addEventListener("keyup", (e) => {
  if (KEYMAP[e.code]) fingerPress(KEYMAP[e.code], false, now());
});

// títere: teclado y botones táctiles
function fingerPress(k, down, t) {
  const pup = app.puppet;
  if (down) app.held.add(k); else app.held.delete(k);
  const l = app.held.has("left"), r = app.held.has("right");
  pup.setMove((r ? 1 : 0) - (l ? 1 : 0));
  pup.setGuard(app.held.has("guard"));
  if (!down) return;
  const lunge = app.held.has("right");          // golpe avanzando = pesado
  if (k === "punch") pup.punch("R", lunge, t);
  else if (k === "punchL") pup.punch("L", lunge, t);
  else if (k === "heavy") pup.punch("R", true, t);
  else if (k === "kick") pup.kick("R", lunge, t);
  else if (k === "special") pup.special(t);
}

// ------------------------------------------------------------------ puntero
const pointers = new Map();
function toLogical(e) {
  const r = view.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
}
view.addEventListener("pointerdown", (e) => {
  audio.unlock();
  if (e.pointerType === "touch") app.touch = true;
  view.setPointerCapture?.(e.pointerId);
  const [x, y] = toLogical(e);
  const z = ui.hit(x, y);
  if (!z) {
    if (game.phase === PH.REPLAY) game.replayDuration = 0;   // tocar = saltar replay
    return;
  }
  if (z.action.startsWith("hold:")) {
    const k = z.action.slice(5);
    pointers.set(e.pointerId, k);
    fingerPress(k, true, now());
  } else act(z.action);
  e.preventDefault();
});
const release = (e) => {
  const k = pointers.get(e.pointerId);
  if (k) { pointers.delete(e.pointerId); fingerPress(k, false, now()); }
};
view.addEventListener("pointerup", release);
view.addEventListener("pointercancel", release);
view.addEventListener("pointermove", (e) => {
  const [x, y] = toLogical(e);
  const z = ui.hit(x, y);
  view.style.cursor = z ? "pointer" : "default";
  if (z && z.id !== null && z.id !== undefined && e.pointerType === "mouse") app.sel = z.id;
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && game.net) wakeLock(true); });

function toggleFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement) el.requestFullscreen?.().then(() => screen.orientation?.lock?.("landscape").catch(() => {})).catch(() => {});
  else document.exitFullscreen?.();
}
document.getElementById("fs")?.addEventListener("click", toggleFullscreen);

// ------------------------------------------------------------------ entrada local por frame
function localInput(t) {
  let res = null;
  if (app.input === "body" && app.visionState === "ready") {
    app.vision.mirror = true;
    app.vision.wantBg = !!ARENAS[game.sel.arena]?.camara;
    app.vision.tick();
    res = app.vision.take();
  } else if (app.input === "fingers") {
    if (myBrain) myBrain.update(game, t);
    res = app.puppet.step(t);
  }
  if (!res) { game.maybeSend(t); return; }
  game.feedLocal(res, t);
  if (res.built && game.net) {
    if (game.videoMode === "canvas") game.myVideo = res.built.cut;
    else if (res.built) encodeThrottled(res, t);
  }
}

let encoding = false, lastEnc = 0;
function encodeThrottled(res, t) {
  if (encoding || t - lastEnc < 1 / C.VIDEO_FPS) return;
  lastEnc = t;
  encoding = true;
  encodeCut(res.built).then((b) => { if (b) game.myVideo = b; }).finally(() => { encoding = false; });
}

function botStep(t, dt) {
  const b = app.bot;
  if (!b) return;
  b.brain.update(b.game, t);
  const res = b.puppet.step(t);
  b.game.pollNet(t);
  b.game.feedLocal(res, t);
  b.game.myVideo = res.built?.cut || null;
  b.game.advance(t, dt);
}

// ------------------------------------------------------------------ render
function headOf(cutWH, xf, fr) {
  if (!fr || !cutWH) return null;
  return combat.headFromFracs(combat.cutoutRect(cutWH, xf), fr);
}

function drawFighters(t) {
  const camBg = ARENAS[game.sel.arena]?.camara && app.vision?.bg ? app.vision.bg : null;
  scene.drawArena(ctx, game.sel.arena, t, camBg);
  const me = game.me;
  if (game.oppCut) {
    scene.pasteFighter(ctx, game.oppCut, game.oppCutWH, game.oppXf, C.P2_COLOR, {
      flip: true, glow: game.oppSuper ? 1 : 0, avatar: game.sel.oppAvatar,
      head: headOf(game.oppCutWH, game.oppXf, game.oppHd), ghost: game.oppStatus.includes(specials.INVULNERABLE),
    });
  }
  if (game.myCut) {
    scene.pasteFighter(ctx, game.myCut, game.myCutWH, game.myXf, C.P1_COLOR, {
      flip: false, hit: Math.max(0, (me.flashUntil - t) / 0.25), glow: me.superReady ? 1 : 0,
      avatar: game.sel.myAvatar, head: headOf(game.myCutWH, game.myXf, game.myHd),
      ghost: me.hasStatus(specials.INVULNERABLE, t),
    });
  }
  if (me.hasStatus(specials.FOG, t)) hud.fog(ctx, t, W * game.oppXf);
}

function drawHud(t, timer) {
  hud.playerPlate(ctx, true, game.myName, game.me.hpInt, game.me.pending, game.me.energy, game.match.wins.me,
                  game.me.superReady, C.P1_COLOR, t, game.sel.myAvatar);
  hud.playerPlate(ctx, false, game.oppName, game.oppHp, game.oppPending, game.oppEnergy, game.match.wins.opp,
                  game.oppSuper, C.P2_COLOR, t, game.sel.oppAvatar);
  if (timer) hud.scoreboard(ctx, game.match.roundNo, game.match.timeLeft(t));
  if (game.net && !game.training) hud.connIndicator(ctx, game.conn, game.rtt);
}

function drawEffects(t) {
  hud.sparks(ctx, game.sparks, t);
  hud.floaters(ctx, game.floaters, t);
  if (game.blocking) hud.blockTag(ctx, game.myXf, game.me.perfectWindow(t));
  if (game.oppBlock) hud.blockTag(ctx, game.oppXf);
  hud.statusTags(ctx, game.myXf, game.me.activeStatuses(t), game.blocking);
  hud.statusTags(ctx, game.oppXf, game.oppStatus, game.oppBlock);
  if (game.me.combo >= 2 && game.me.comboAlive(t)) hud.combo(ctx, true, game.me.combo, 1 - (game.me.comboUntil - t) / C.COMBO_WINDOW);
  for (const b of game.banners) hud.banner(ctx, b.text, b.color, (t - b.born) / b.life, b.subtitle);
  const lbl = game.party.label(t);
  if (lbl) hud.toast(ctx, lbl);
}

function drawPreview(c, x, y, w, h) {
  // mini ring con tu cuerpo en vivo: se dibuja en la escena y se copia
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  if (!drawPreview.cv) { drawPreview.cv = document.createElement("canvas"); drawPreview.cv.width = W; drawPreview.cv.height = H; }
  const pc = drawPreview.cv.getContext("2d");
  scene.drawArena(pc, game.sel.arena, now());
  if (game.myCut) {
    scene.pasteFighter(pc, game.myCut, game.myCutWH, 0.5 + (game.myXf - 0.5) * 0.6, C.P1_COLOR,
                       { avatar: game.sel.myAvatar, head: headOf(game.myCutWH, 0.5 + (game.myXf - 0.5) * 0.6, game.myHd) });
  } else {
    note(pc, app.visionState === "loading" ? "Encendiendo la cámara…" : "Ponte frente a la cámara", C.WHITE, W / 2, H / 2, { anchor: "center" });
  }
  c.drawImage(drawPreview.cv, 0, 60, W, H - 60, x, y, w, h * 1.0);
  c.restore();
}

function compose(t) {
  ui.begin();
  const p = game.phase;
  const anim = t - game.phaseStart;
  if (app.loading) return S.drawLoading(ctx, app.loading);
  if (p === PH.BOOT) return S.drawBoot(ctx, app.boot);
  if (p === PH.TITLE) {
    return S.drawTitle(ctx, ui, { anim: t, sel: app.sel, name: app.name, input: app.input, sound: app.sound,
                                  notice: t < app.noticeUntil ? app.notice : null });
  }
  if (p === PH.HELP) return S.drawHelp(ctx, ui);
  if (p === PH.JOIN) return S.drawJoin(ctx, ui, { anim: t, code: app.code, input: app.input, touch: app.touch, notice: t < app.noticeUntil ? app.notice : null });
  if (p === PH.HOST) {
    const n = app.pendingNet;
    const status = !n ? ["SIN CONEXION", C.BAD] : !n.connected ? ["CONECTANDO AL SERVIDOR", C.MUTED]
      : n.players < 2 ? [app.quick ? "BUSCANDO RIVAL" : "ESPERANDO A TU RIVAL", C.ELECTRIC] : ["¡LLEGO TU RIVAL!", C.GOOD];
    const link = inviteLink().replace(/^https?:\/\//, "");
    S.drawHost(ctx, ui, {
      anim: t, code: app.code, qr: app.qr, quick: app.quick, copied: t < app.copied, sel: app.sel,
      linkShort: link.length > 34 ? link.slice(0, 33) + "…" : link, status, waiting: !n || n.players < 2,
      calib: app.input === "body" ? game.calib
        : [true, app.touch ? "Sin cámara: peleas con botones" : "Prueba: A D moverte, J golpe, S guardia", 1],
      checklist: game.checklist,
      footer: t < app.noticeUntil ? app.notice : null,
    }, drawPreview);
    return;
  }
  const conRival = !!game.net && game.net.players >= 2;
  if (p === PH.MODE_SEL) return S.drawModeSelect(ctx, ui, { cursor: game.sel.mode, ok: game.sel.modeOk, autoridad: game.sel.autoridad, timeLeft: game.selTimeLeft(t) });
  if (p === PH.AVATAR_SEL) {
    return S.drawAvatarSelect(ctx, ui, { cursor: game.sel.myAvatar, ok: game.sel.myAvOk, oppAvatar: game.sel.oppAvatar,
                                         oppOk: game.sel.oppAvOk, conRival, timeLeft: game.selTimeLeft(t) });
  }
  if (p === PH.ARENA_SEL) return S.drawArenaSelect(ctx, ui, { cursor: game.sel.arena, ok: game.sel.arenaOk, autoridad: game.sel.autoridad, timeLeft: game.selTimeLeft(t) });
  const avatars = [game.sel.myAvatar, game.sel.oppAvatar], names = [game.myName, game.oppName];
  if (p === PH.WAIT) {
    drawFighters(t);
    hud.status(ctx, game.net?.connected ? "esperando rival..." : "conectando...", C.ELECTRIC);
    hud.connIndicator(ctx, game.conn, game.rtt);
    S.footer(ctx, `SALA ${game.room}`);
    return;
  }
  if (p === PH.READY) { S.drawReady(ctx, ui, { me: game.meReady, opp: game.oppReady, avatars, names, mode: game.mode, arena: game.sel.arena }); return quit(); }
  if (p === PH.VS) { S.drawVs(ctx, { anim, avatars, names, mode: game.mode, arena: game.sel.arena }); return quit(); }
  if (p === PH.MATCH_END) {
    return S.drawMatchEnd(ctx, ui, { summary: game.match.summary(), avatars, names, sel: app.sel,
                                     clipLabel: app.clipLabel || (app.lastKO ? "CLIP DEL KO" : "SIN KO"), oppWantsRematch: false });
  }
  if (p === PH.REPLAY) return composeReplay(t);
  drawFighters(t);
  drawHud(t, p === PH.FIGHT);
  if (p === PH.FIGHT) {
    drawEffects(t);
    hud.hitFlash(ctx, (game.me.flashUntil - t) / 0.25);
    if (app.input === "fingers" && !myBrain && app.touch) S.drawTouchPad(ctx, ui, app.held, game.me.superReady, t);
    else if (app.input === "fingers" && !myBrain) {
      note(ctx, "A D mover · J puño · K patada · L fuerte · S guardia · I especial", C.MUTED_DK, 10, H - 24, { size: 20, shadow: null });
    }
    if (!game.quitPrompt) S.drawPauseButton(ctx, ui);
  } else if (p === PH.COUNTDOWN) {
    const el = t - game.countdownStart;
    if (el < C.COUNTDOWN_SECS) hud.countdown(ctx, String(C.COUNTDOWN_SECS - Math.floor(el)), 1 + (1 - (el % 1)) * 0.3);
    else hud.countdown(ctx, "FIGHT!");
  } else if (p === PH.ROUND_END) {
    const r = game.roundResult;
    if (r === "draw") S.drawRoundResult(ctx, "EMPATE", C.WHITE, game.me.hp <= 0 && game.oppHp <= 0 ? "DOBLE KO" : null);
    else S.drawRoundResult(ctx, (r === "me" ? game.myName : game.oppName).toUpperCase(), r === "me" ? C.ELECTRIC : C.RED, "GANA EL ROUND");
  }
  if (app.debug && p === PH.FIGHT) {
    const pts = game.myLms && game.myCrop ? combat.limbPoints(game.myLms, game.myCrop, game.myFrameWH, game.myXf) : {};
    const ohb = combat.opponentHurtbox(game.oppCutWH, game.oppXf, game.oppHb);
    hud.debug(ctx, pts, ohb, null, game.actions.debug);
  }
  quit();
}

function quit() { if (game.quitPrompt) S.drawQuitOverlay(ctx, ui); }

function composeReplay(t) {
  const el = t - game.koAt;
  const pl = app.replayPlayer;
  if (el < C.KO_FREEZE_SECS || !pl) {
    const last = app.lastKO?.[app.lastKO.length - 1];
    if (last) { ctx.imageSmoothingEnabled = true; ctx.drawImage(last, 0, 0, W, H); }
    fill(ctx, [0, 0, 0], 0, 0, W, H, 0.35);
    S.drawKO(ctx, el / C.KO_FREEZE_SECS);
  } else {
    if (pl.start === null) pl.begin(t);
    const fr = pl.frameAt(t);
    if (fr) { ctx.imageSmoothingEnabled = true; ctx.drawImage(fr, 0, 0, W, H); }
    fill(ctx, C.INK_BG2, 0, 0, W, 40, 0.8);
    text(ctx, "REPLAY", 24, C.ELECTRIC, 20, 8, { shadow: C.INK_BG2 });
    note(ctx, "toca para saltar", C.MUTED, W - 16, 4, { anchor: "topright", size: 24 });
    fill(ctx, C.INK_PANEL, 0, H - 6, W, 6);
    fill(ctx, C.ELECTRIC, 0, H - 6, W * pl.progress(t), 6);
  }
  quit();
}

// ------------------------------------------------------------------ clip
async function makeClip() {
  if (!app.lastKO || app.clipBusy) { notice("NO HUBO KO QUE GRABAR"); return; }
  app.clipBusy = true;
  app.clipLabel = "GRABANDO...";
  try {
    const winnerName = game.match.winner === "opp" ? game.oppName : game.myName;
    const file = await recordClip(app.lastKO, (c, k, tt) => {
      c.fillStyle = "rgba(8,11,24,0.75)"; c.fillRect(0, 0, 960, 44);
      text(c, "PELEAP", 24, C.ELECTRIC, 16, 10, { shadow: C.INK_BG2 });
      note(c, "KO en cámara lenta", C.WHITE, 190, 6, { size: 28 });
      note(c, SITE.replace(/^https?:\/\//, ""), C.WHITE, 944, 6, { size: 28, anchor: "topright" });
      if (k > 0.82) {
        c.fillStyle = `rgba(8,11,24,${Math.min(0.85, (k - 0.82) * 6)})`; c.fillRect(0, 0, 960, 540);
        text(c, `${winnerName} GANA`, 40, C.ELECTRIC, 480, 250, { anchor: "center", shadow: C.INK_BG2 });
        note(c, "¿Te atreves? Pelea gratis en el navegador", C.WHITE, 480, 300, { anchor: "center" });
      }
      void tt;
    });
    if (!file) { notice("TU NAVEGADOR NO GRABA VIDEO"); return; }
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "PeleAP · KO", text: `KO en PeleAP · ${SITE}` }); }
      catch {}
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    app.clipLabel = "CLIP LISTO";
    window.__peleap.lastClip = { size: file.size, type: file.type };
  } finally {
    app.clipBusy = false;
  }
}

// ------------------------------------------------------------------ eventos del juego
function handleGameEvents(t) {
  for (const ev of game.events.splice(0)) {
    if (ev.type === "took") navigator.vibrate?.(ev.blocked ? 15 : ev.heavy ? 90 : 40);
    if (ev.type === "round_start") app.replay.clear();
    if (ev.type === "round_end" && ev.ko) {
      app.lastKO = app.replay.snapshot();
      app.replayPlayer = new ReplayPlayer(app.lastKO);
      game.replayDuration = C.KO_FREEZE_SECS + app.replayPlayer.duration;
      app.clipLabel = null;
    }
    if (ev.type === "match_end") { app.sel = 0; wakeLock(false); }
    if (ev.type === "room_error" && app.quick && game.phase === PH.HOST) {
      // sala pública llena: probar la siguiente
      app.quickIdx = (app.quickIdx % QUICK_ROOMS) + 1;
      app.code = `PUBLICA${app.quickIdx}`;
      openPending(app.code);
    }
  }
}

function pollPending(t) {
  const n = app.pendingNet;
  if (!n) return;
  // el relay rechaza salas llenas con un evento "error"
  for (const ev of n._in) {
    if (ev.type === "error") {
      n._in = [];
      if (app.quick) {
        app.quickIdx = (app.quickIdx % QUICK_ROOMS) + 1;
        app.code = `PUBLICA${app.quickIdx}`;
        openPending(app.code);
      } else {
        notice("ESA SALA ESTA LLENA", 5);
        leaveToTitle();
      }
      return;
    }
  }
  if (n.players >= 2) {
    app.pendingNet = null;
    app.sparring = false;
    audio.play("start");
    attachToRoom(n, app.code);
    void t;
  }
}

// ------------------------------------------------------------------ bucle
let prev = performance.now() / 1000;
let fpsN = 0, fpsT = prev;
function frame() {
  const t = performance.now() / 1000;
  const dt = Math.min(0.1, t - prev);
  prev = t;
  if (game.phase === PH.BOOT) bootTick(t);
  else {
    pollPending(t);
    game.pollNet(t);
    localInput(t);
    game.advance(t, dt);
    botStep(t, dt);
    handleGameEvents(t);
    if (game.phase === PH.HOST && app.sparring) { /* sparring: la escena de pelea se dibuja abajo */ }
  }
  const p = game.phase;
  // botón de pantalla completa solo en menús (en pelea y selección estorba)
  const menu = MENU_PHASES.has(p);
  if (menu !== app.menu) { app.menu = menu; document.body.classList.toggle("menu", menu); }
  if (!(game.feel.hitstopped(t) && p === PH.FIGHT)) {
    compose(t);
    if (p === PH.FIGHT) app.replay.push(sceneCv, t);
  }
  const [dx, dy] = p === PH.FIGHT || p === PH.REPLAY ? game.feel.cameraOffset(t) : [0, 0];
  if (dx || dy) { vctx.fillStyle = "#000"; vctx.fillRect(0, 0, W, H); }
  vctx.drawImage(sceneCv, dx, dy);
  fpsN++;
  if (t - fpsT > 1) { app.fps = fpsN / (t - fpsT); fpsN = 0; fpsT = t; }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ arranque
async function bootTick(t) {
  const b = app.boot;
  if (b.doneAt === null && b.loaded >= b.total) b.doneAt = t;
  const paced = Math.min(1, (t - b.t0) / 1.2);
  b.progress = Math.min(paced, b.loaded / b.total);
  b.anim = t - b.t0;
  b.doneFor = b.doneAt !== null && paced >= 1 ? t - Math.max(b.doneAt, b.t0 + 1.2) : null;
  if (b.doneFor !== null && b.doneFor > 0.9) {
    const code = cleanCode(location.hash.slice(1));
    if (code) { app.code = code; game.go(PH.JOIN, t); }
    else game.go(PH.TITLE, t);
    if (Q.get("go") === "cpu") act("cpu");
    else if (Q.get("go") === "enter" && code) act("enter");
    else if (Q.get("go") === "host") act("host");
    else if (Q.get("go") === "quick") act("quick");
  }
}

async function boot() {
  const t0 = now();
  game.go(PH.BOOT, t0);
  const steps = preloadSteps(ARENAS, AVATARES);
  app.boot = { t0, total: steps.length + 1, loaded: 0, label: "fuentes", progress: 0, anim: 0, doneAt: null, doneFor: null };
  requestAnimationFrame(frame);
  await loadFonts();
  app.boot.loaded++;
  for (const [label, fn] of steps) {
    app.boot.label = label;
    await fn();
    app.boot.loaded++;
  }
  window.__peleap.booted = true;
}
window.addEventListener("hashchange", () => {
  const code = cleanCode(location.hash.slice(1));
  if (code && code !== app.code && (game.phase === PH.TITLE)) { app.code = code; game.go(PH.JOIN, now()); }
});
boot();
void IMG; void rgb; void MATCH_PHASES;
