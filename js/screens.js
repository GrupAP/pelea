// screens.js — todas las pantallas fuera del ring, en la dirección de arte
// "pixel puro" del escritorio (title.py, selects.py, screens.py, lobby.py),
// pero TOCABLES: cada pantalla declara sus botones en el registro UI.
import { CONFIG as C, ARENAS, AVATARES, ARENA_IDS, AVATAR_IDS, MODO_IDS, SPECIALS } from "./data.js";
import { W, H, PX, IMG, rgb, fill, rect, text, note, panel, border, segBar, triangle, rule,
         heading, backdrop, labelFit, blit, button, pulse, wrap, textW, fitStr } from "./gfx.js";
import { SEL_SECS } from "./game.js";

// ============================================================ logo de bloques
const GLYPHS = {
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
};
const WORD = "PELEAP", GOLD_FROM = 4, COLS = WORD.length * 6 - 1, ROWS = 7;
const noise = (a, b = 0) => {
  let n = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) & 0xffff) / 0xffff;
};
const CELLS = (() => {
  const cells = [];
  [...WORD].forEach((ch, li) => GLYPHS[ch].forEach((line, r) => [...line].forEach((b, c) => {
    if (b === "#") cells.push([li * 6 + c, r, li]);
  })));
  cells.sort((p, q) => p[0] + noise(p[0], p[1]) * 5 - (q[0] + noise(q[0], q[1]) * 5));
  return cells;
})();
export const logoSize = (cell = 12) => [COLS * cell - PX, ROWS * cell - PX];
const blockColor = (l) => (l >= GOLD_FROM ? C.ELECTRIC : C.WHITE);

export function drawLogo(ctx, cx, cy, cell = 12, glitch = 0, tick = 0) {
  const [w, h] = logoSize(cell);
  const x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2), side = cell - PX, off = cell / 2;
  for (const [dx, dy, sh] of [[off, off, true], [0, 0, false]]) {
    for (const [c, r, l] of CELLS) {
      let shove = 0;
      if (glitch > 0) { shove = Math.round((noise(r, tick) - 0.5) * 2 * glitch); shove -= shove % PX; }
      fill(ctx, sh ? C.RED_DK : blockColor(l), x0 + dx + c * cell + shove, y0 + dy + r * cell, side, side);
    }
  }
}

export function drawBoot(ctx, st) {
  backdrop(ctx);
  const cell = 12, [w, h] = logoSize(cell);
  const x0 = (W - w) / 2, y0 = 190 - h / 2, side = cell - PX;
  const prog = Math.max(0, Math.min(1, st.progress));
  const tick = Math.floor(st.anim * 24);
  if (st.doneFor === null) {
    const filled = Math.floor(prog * CELLS.length);
    CELLS.forEach(([c, r, l], i) => {
      const x = x0 + c * cell, y = y0 + r * cell;
      if (i >= filled) rect(ctx, C.INK_PANEL2, x, y, side, side, PX);
      else fill(ctx, i >= filled - 5 ? C.SPARK : blockColor(l), x, y, side, side);
    });
  } else {
    drawLogo(ctx, W / 2, 190, cell, Math.max(0, 1 - st.doneFor / 0.7) * 36, tick);
  }
  segBar(ctx, x0, y0 + h + 40, w, 12, prog, C.ELECTRIC, { segs: 28, border: C.INK_LINE });
  text(ctx, `${String(Math.floor(prog * 100)).padStart(3, " ")}%`, 16, C.WHITE, x0 + w, y0 + h + 66, { anchor: "topright", shadow: C.INK_BG2 });
  if (st.doneFor === null) note(ctx, st.label || "", C.MUTED, x0, y0 + h + 60);
  else text(ctx, "PELEA CON TU CUERPO", 16, C.ELECTRIC, x0, y0 + h + 66, { shadow: C.INK_BG2 });
}

// ============================================================ título / inicio
const PAIR_SECS = 4.0;
const nice = (caps) => caps.toLowerCase().split(" ").map((w, i) =>
  i && ["de", "del", "la", "el", "y"].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
export { nice };

function legends(ctx, now, y = H) {
  const pair = Math.floor(now / PAIR_SECS) % (AVATAR_IDS.length / 2);
  const left = AVATAR_IDS[pair * 2], right = AVATAR_IDS[pair * 2 + 1];
  const t = Math.max(0, Math.min(1, (now % PAIR_SECS) / 0.28));
  const off = Math.round(((1 - t) ** 2 * 160) / 8) * 8;
  blit(ctx, IMG.bust[left], -24 - off, y - 384, 288, 384);
  blit(ctx, IMG.bust[right], W - 288 + 24 + off, y - 384, 288, 384, true);
  return [left, right];
}

/** Pantalla de inicio: lo esencial a un toque. */
export function drawTitle(ctx, ui, st) {
  backdrop(ctx);
  const now = st.anim;
  const [left, right] = legends(ctx, now);
  drawLogo(ctx, W / 2, 92, 10);
  const r = text(ctx, "PELEA CON TU CUERPO", 16, C.WHITE, W / 2, 152, { anchor: "center", shadow: C.INK_BG2 });
  rule(ctx, W / 2, r.bottom + 8, logoSize(10)[0], C.ELECTRIC);
  const bw = 400, bx = W / 2 - bw / 2;
  const items = [
    ["RETAR A UN AMIGO", "host", "Crea una sala y mándale el link"],
    ["PELEA RAPIDA", "quick", "Contra quien esté conectado ahora"],
    ["ENTRENAR VS CPU", "cpu", "Practica contra la máquina"],
  ];
  items.forEach(([label, act, sub], i) => {
    button(ctx, ui, bx, 186 + i * 74, bw, 62, label, act, { focus: st.sel === i, sub, size: 16, id: i });
  });
  // ajustes: cuatro fichas (rótulo chico + valor) del mismo ancho que los botones
  settingsRow(ctx, ui, bx, 412, bw, [
    ["TU NOMBRE", st.name, "name"],
    ["CONTROL", st.input === "body" ? "CAMARA" : "DEDOS", "input"],
    ["SONIDO", st.sound ? "SI" : "NO", "sound"],
    ["AYUDA", "CONTROLES", "help"],
  ], st.sel, 3);
  caption(ctx, AVATARES[left], 12, false);
  caption(ctx, AVATARES[right], W - 12, true);
  if (st.notice) hudNotice(ctx, st.notice);
}

/** Placa con el nombre de la leyenda del retrato (sobre el busto, legible). */
function caption(ctx, av, x, right) {
  // la fuente pixel no trae mayúsculas acentuadas (sí la Ñ)
  const name = av.nombre.toUpperCase().normalize("NFD").replace(/(?!\u0303)[\u0300-\u036f]/g, "").normalize("NFC");
  const from = nice(av.origin);
  const w = Math.max(textW(ctx, name, 8), textW(ctx, from, 20, true)) + 20, h = 40, y = H - h - 12;
  const x0 = right ? x - w : x;
  fill(ctx, C.INK_BG2, x0, y, w, h, 0.85);
  fill(ctx, right ? C.RED : C.ELECTRIC, right ? x0 + w - PX : x0, y, PX, h);
  text(ctx, name, 8, C.WHITE, x0 + 10, y + 8);
  note(ctx, from, C.MUTED, x0 + 10, y + 18, { size: 20, shadow: null });
}

/** Fila de fichas de ajuste: [rótulo, valor, acción]; ids desde ``id0``. */
function settingsRow(ctx, ui, x0, y, total, chips, sel, id0) {
  const gap = 8, w = Math.floor((total - gap * (chips.length - 1)) / chips.length), h = 44;
  chips.forEach(([cap, val, act], i) => {
    const x = x0 + i * (w + gap), on = sel === id0 + i;
    panel(ctx, x, y, w, h, on ? C.INK_PANEL2 : C.INK_BG, on ? C.ELECTRIC : C.INK_LINE);
    text(ctx, cap, 8, C.MUTED, x + w / 2, y + 14, { anchor: "center" });
    text(ctx, fitStr(ctx, val, 8, w - 12), 8, on ? C.ELECTRIC : C.WHITE, x + w / 2, y + 31, { anchor: "center" });
    ui.zone(x, y, w, h, act, id0 + i);
  });
}

export function hudNotice(ctx, s, color = C.RED) {
  ctx.font = "16px PeleapPixel";
  const tw = Math.min(W - 40, ctx.measureText(s).width + 30);
  panel(ctx, W / 2 - tw / 2, 160 - 22, tw, 40, C.INK_BG2, color);
  text(ctx, s, 16, color, W / 2, 160 - 2, { anchor: "center" });
}

// ============================================================ sala (invitar)
/** HOST: código grande + QR + compartir + tu preview y calibración. */
export function drawHost(ctx, ui, st, drawPreview) {
  backdrop(ctx);
  heading(ctx, st.quick ? "BUSCANDO RIVAL" : "TU SALA", C.WHITE, 30);
  // panel izquierdo: código + QR + botones
  panel(ctx, 24, 64, 440, 420, C.INK_PANEL, C.INK_LINE);
  if (!st.quick) {
    text(ctx, "CODIGO", 8, C.MUTED, 48, 84);
    text(ctx, st.code, 40, C.ELECTRIC, 48, 100, { shadow: C.INK_BG2 });
    if (st.qr) {
      fill(ctx, [255, 255, 255], 300, 84, 144, 144);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(st.qr, 304, 88, 136, 136);
    }
    note(ctx, "Mándale el link", C.WHITE, 48, 152, { size: 24 });
    note(ctx, "o que escanee el QR.", C.MUTED, 48, 176, { size: 24 });
    note(ctx, st.linkShort, C.ELECTRIC, 48, 236, { size: 24 });
    const bw = 194;
    button(ctx, ui, 48, 272, bw, 48, st.copied ? "COPIADO" : "COPIAR LINK", "copy", { focus: st.sel === 0, size: 8, id: 0 });
    button(ctx, ui, 48 + bw + 8, 272, bw, 48, "COMPARTIR", "share", { focus: st.sel === 1, size: 8, id: 1, accent: C.GOOD });
  } else {
    text(ctx, "PELEA RAPIDA", 24, C.ELECTRIC, 48, 100, { shadow: C.INK_BG2 });
    note(ctx, "Te emparejamos con la próxima persona", C.WHITE, 48, 150, { size: 24 });
    note(ctx, "que entre a pelear (web o escritorio).", C.WHITE, 48, 174, { size: 24 });
    note(ctx, `Sala pública ${st.code}`, C.MUTED, 48, 210, { size: 20 });
  }
  // estado de conexión
  const dots = ".".repeat(1 + (Math.floor(st.anim * 2) % 3));
  const [label, col] = st.status;
  text(ctx, label + (st.waiting ? dots : ""), 8, col, 48, 342);
  const sparY = 370;
  button(ctx, ui, 48, sparY, 392, 48, "PRACTICAR CON LA CPU MIENTRAS", "spar", { focus: st.sel === 2, size: 8, id: 2, accent: C.ORANGE });
  button(ctx, ui, 48, sparY + 56, 392, 36, "SALIR", "back", { focus: st.sel === 3, size: 8, id: 3, fill: C.INK_BG });

  // panel derecho: tú, en vivo
  panel(ctx, 480, 64, 456, 420, C.INK_BG2, C.INK_LINE);
  drawPreview(ctx, 484, 68, 448, 300);
  const [ok, msg, prog] = st.calib;
  segBar(ctx, 500, 380, 416, 10, prog, ok ? C.GOOD : C.ELECTRIC, { segs: 16, border: C.INK_LINE });
  note(ctx, msg, ok ? C.GOOD : C.WHITE, 500, 396, { size: 24 });
  const ck = st.checklist;
  const items = [["MOVERTE", ck.moved], ["GOLPEAR", ck.punched], ["CUBRIRTE", ck.blocked]];
  items.forEach(([n, done], i) => {
    const x = 500 + i * 140;
    fill(ctx, done ? C.GOOD : C.INK_PANEL2, x, 440, 14, 14);
    text(ctx, n, 8, done ? C.GOOD : C.MUTED, x + 22, 443);
  });
  footer(ctx, st.footer || "Mientras llega tu rival, prueba tus golpes");
}

export function footer(ctx, msg, color = C.ELECTRIC) {
  fill(ctx, C.INK_BG, 0, H - 44, W, 44);
  fill(ctx, C.INK_LINE, 0, H - 44, W, PX);
  text(ctx, msg, 16, color, W / 2, H - 21, { anchor: "center", shadow: C.INK_BG2 });
}

/** JOIN: llegaste por un link. Un toque (gesto) para cámara + sonido. */
export function drawJoin(ctx, ui, st) {
  backdrop(ctx);
  legends(ctx, st.anim);
  drawLogo(ctx, W / 2, 80, 8);
  text(ctx, "TE RETARON A PELEAR", 24, C.WHITE, W / 2, 150, { anchor: "center", shadow: C.INK_BG2 });
  rule(ctx, W / 2, 172, 460, C.ELECTRIC);
  text(ctx, `SALA ${st.code}`, 16, C.ELECTRIC, W / 2, 196, { anchor: "center", shadow: C.INK_BG2 });
  const p = 0.5 + 0.5 * pulse(st.anim, 2);
  button(ctx, ui, W / 2 - 200, 232, 400, 84, "ENTRAR AL RING", "enter", { focus: true, size: 24, accent: [Math.round(217 + 38 * p), 179, 57] });
  button(ctx, ui, W / 2 - 200, 330, 400, 40, st.input === "body" ? "CONTROL: CUERPO (CAMARA)" : "CONTROL: DEDOS (SIN CAMARA)", "input", { size: 8 });
  if (st.input === "body") {
    note(ctx, "Aléjate unos 2 metros: que se te vea de cuerpo entero.", C.WHITE, W / 2, 392, { anchor: "center", size: 24 });
    note(ctx, "Tu video no se graba: solo tu silueta viaja a tu rival.", C.MUTED, W / 2, 418, { anchor: "center", size: 20 });
  } else {
    note(ctx, st.touch ? "Peleas con botones en la pantalla." : "Peleas con el teclado: A D, J, K, S.", C.WHITE, W / 2, 392, { anchor: "center", size: 24 });
    note(ctx, "Con cámara es mejor: tu cuerpo es el control.", C.MUTED, W / 2, 418, { anchor: "center", size: 20 });
  }
  if (st.notice) hudNotice(ctx, st.notice);
}

export function drawLoading(ctx, st) {
  backdrop(ctx);
  drawLogo(ctx, W / 2, 150, 8);
  const [w] = logoSize(8);
  segBar(ctx, W / 2 - w / 2, 230, w, 12, st.progress, C.ELECTRIC, { segs: 20, border: C.INK_LINE });
  text(ctx, st.label, 16, C.WHITE, W / 2, 270, { anchor: "center", shadow: C.INK_BG2 });
  if (st.sub) note(ctx, st.sub, C.MUTED, W / 2, 300, { anchor: "center", size: 24 });
}

// ============================================================ ayuda
export function drawHelp(ctx, ui) {
  backdrop(ctx);
  heading(ctx, "COMO SE JUEGA");
  const rows = [
    ["MOVERTE", "Da pasos a los lados", "A D o flechas"],
    ["GOLPE", "Lanza un puño o una patada", "J puño, K patada"],
    ["GOLPE FUERTE", "Más rápido y estirado: más daño", "L"],
    ["BLOQUEAR", "Cúbrete la cara con las dos manos", "S (mantén)"],
    ["PARRY", "Cúbrete justo antes del golpe", "S a tiempo"],
    ["ESPECIAL", "Con la barra llena, alza los brazos", "I"],
  ];
  text(ctx, "CON TU CUERPO", 8, C.ELECTRIC, 300, 78);
  text(ctx, "CON TECLADO", 8, C.ELECTRIC, 720, 78);
  rows.forEach(([a, b, k], i) => {
    const y = 104 + i * 46;
    text(ctx, a, 16, C.WHITE, 40, y);
    note(ctx, b, C.MUTED, 300, y - 6, { size: 24 });
    note(ctx, k, C.ELECTRIC, 720, y - 6, { size: 24 });
  });
  note(ctx, "Gana 2 de 3 rounds. Cada leyenda tiene su especial propio.", C.WHITE, W / 2, 392, { anchor: "center", size: 24 });
  note(ctx, "Cámara a la altura del pecho, a 2 metros. En el celular sin cámara: botones.", C.MUTED, W / 2, 420, { anchor: "center", size: 20 });
  button(ctx, ui, W / 2 - 120, 446, 240, 40, "VOLVER", "back", { focus: true, size: 16 });
}

// ============================================================ selección
function timerChip(ctx, left, x = W - 70, y = 26) {
  if (left === null || left === undefined) return;
  const s = Math.ceil(left);
  panel(ctx, x - 40, y - 18, 80, 36, C.INK_BG2, s <= 3 ? C.RED : C.INK_LINE);
  text(ctx, String(s).padStart(2, "0"), 24, s <= 3 ? C.RED : C.WHITE, x, y, { anchor: "center" });
}

export function drawModeSelect(ctx, ui, st) {
  backdrop(ctx);
  heading(ctx, "ELIGE EL MODO");
  timerChip(ctx, st.timeLeft);
  const cw = 200, ch = 250, gap = 20, x0 = (W - (cw * 4 + gap * 3)) / 2, y0 = 96;
  MODO_IDS.forEach((mid, i) => {
    const m = C.PARTY_MODES[mid];
    const x = x0 + i * (cw + gap);
    const on = st.cursor === mid;
    panel(ctx, x, y0, cw, ch, on ? C.INK_PANEL2 : C.INK_PANEL, on ? (st.ok ? C.GOOD : C.ELECTRIC) : C.INK_LINE);
    const icon = IMG.icon[{ NORMAL: "normal", TURBO: "turbo", IRON: "iron", SUDDEN: "sudden" }[mid]];
    blit(ctx, icon, x + cw / 2 - 32, y0 + 22, 64, 64);
    labelFit(ctx, m.label.toUpperCase(), 16, on ? C.ELECTRIC : C.WHITE, x + cw / 2, y0 + 112, cw - 20);
    m.reglas.forEach((rg, k) => note(ctx, rg, C.MUTED, x + cw / 2, y0 + 150 + k * 26, { anchor: "midtop", size: 24 }));
    if (st.autoridad) ui.zone(x, y0, cw, ch, `pick:mode:${mid}`);
  });
  const msg = st.autoridad ? (st.ok ? "¡LISTO!" : "TOCA UN MODO Y CONFIRMA") : "TU RIVAL ELIGE EL MODO...";
  if (st.autoridad && !st.ok) button(ctx, ui, W / 2 - 150, 374, 300, 54, "CONFIRMAR", "confirm:mode", { focus: true, size: 16 });
  footer(ctx, msg);
}

export function drawAvatarSelect(ctx, ui, st) {
  backdrop(ctx);
  heading(ctx, "ELIGE TU LEYENDA");
  timerChip(ctx, st.timeLeft);
  const cid = st.cursor;
  const av = AVATARES[cid];
  blit(ctx, IMG.bust[cid], -40, H - 44 - 384, 288, 384);
  // ficha
  const sp = SPECIALS[cid];
  fill(ctx, C.ELECTRIC, 236, 64, 30, 18);
  text(ctx, "1P", 8, C.INK_BG2, 251, 73, { anchor: "center" });
  note(ctx, nice(av.origin), C.MUTED, 274, 60, { size: 24 });
  let y = 96;
  for (const line of wrap(av.nombre, 13)) { text(ctx, line, 24, C.WHITE, 236, y, { shadow: C.INK_BG2 }); y += 30; }
  rule(ctx, 236 + 90, y + 2, 180, C.ELECTRIC);
  text(ctx, sp.name, 16, C.ELECTRIC, 236, y + 14, { shadow: C.INK_BG2 });
  wrap(sp.desc, 22).forEach((l, i) => note(ctx, l, C.WHITE, 236, y + 40 + i * 24, { size: 24 }));
  // rival
  const oc = st.oppAvatar;
  if (st.conRival) {
    blit(ctx, IMG.face[oc], W - 104, 64, 80, 80, true);
    rect(ctx, st.oppOk ? C.GOOD : C.RED, W - 104, 64, 80, 80, PX);
    text(ctx, st.oppOk ? "RIVAL LISTO" : "RIVAL ELIGE", 8, st.oppOk ? C.GOOD : C.MUTED, W - 64, 156, { anchor: "midtop" });
  }
  // grilla 6x2
  const cell = 76, gx = W - 24 - cell * 6 - 5 * 8, gy = 210;
  AVATAR_IDS.forEach((id, i) => {
    const x = gx + (i % 6) * (cell + 8), yy = gy + Math.floor(i / 6) * (cell + 8);
    fill(ctx, C.INK_PANEL, x, yy, cell, cell);
    blit(ctx, IMG.face[id], x + 2, yy + 2, cell - 4, cell - 4);
    const on = id === cid;
    rect(ctx, on ? (st.ok ? C.GOOD : C.ELECTRIC) : C.INK_LINE, x, yy, cell, cell, on ? PX * 2 : PX);
    if (st.conRival && id === oc) { fill(ctx, C.RED, x + cell - 22, yy + 2, 20, 14); text(ctx, "2P", 8, C.WHITE, x + cell - 12, yy + 9, { anchor: "center" }); }
    ui.zone(x, yy, cell, cell, `pick:avatar:${id}`);
  });
  if (!st.ok) button(ctx, ui, gx, gy + 2 * (cell + 8) + 6, cell * 6 + 40, 50, "CONFIRMAR", "confirm:avatar", { focus: true, size: 16 });
  footer(ctx, st.ok ? (st.conRival && !st.oppOk ? "ESPERANDO A TU RIVAL..." : "¡LISTO!") : "TOCA UNA LEYENDA Y CONFIRMA");
}

export function drawArenaSelect(ctx, ui, st) {
  backdrop(ctx);
  heading(ctx, "ELIGE LA ARENA");
  timerChip(ctx, st.timeLeft);
  const aid = st.cursor;
  const a = ARENAS[aid];
  // preview grande
  const pw = 520, ph = 292, px = 24, py = 70;
  fill(ctx, C.INK_BG2, px - 4, py - 4, pw + 8, ph + 8);
  blit(ctx, IMG.arena[aid], px, py, pw, ph);
  rect(ctx, st.ok ? C.GOOD : C.ELECTRIC, px - 4, py - 4, pw + 8, ph + 8, PX);
  text(ctx, a.nombre, 16, C.WHITE, px, py + ph + 18, { shadow: C.INK_BG2 });
  note(ctx, a.desc, C.MUTED, px, py + ph + 40, { size: 24 });
  // grilla
  const tw = 176, th = 99, gx = 568, gy = 70;
  ARENA_IDS.forEach((id, i) => {
    const x = gx + (i % 2) * (tw + 12), y = gy + Math.floor(i / 2) * (th + 12);
    blit(ctx, IMG.thumb[id], x, y, tw, th);
    rect(ctx, id === aid ? (st.ok ? C.GOOD : C.ELECTRIC) : C.INK_LINE, x, y, tw, th, id === aid ? PX * 2 : PX);
    if (st.autoridad) ui.zone(x, y, tw, th, `pick:arena:${id}`);
  });
  if (st.autoridad && !st.ok) button(ctx, ui, px + pw - 240, py + ph + 14, 240, 50, "CONFIRMAR", "confirm:arena", { focus: true, size: 16 });
  footer(ctx, st.autoridad ? (st.ok ? "¡LISTO!" : "TOCA UNA ARENA Y CONFIRMA") : "TU RIVAL ELIGE LA ARENA...");
}

// ============================================================ ready / VS
function versus(ctx, avatars, names, k = 1) {
  const off = Math.round((1 - k) * 300);
  blit(ctx, IMG.bust[avatars[0]], -20 - off, H - 384 - 44, 288, 384);
  blit(ctx, IMG.bust[avatars[1]], W - 268 + off, H - 384 - 44, 288, 384, true);
  text(ctx, names[0].toUpperCase(), 24, C.ELECTRIC, 40, 40, { shadow: C.INK_BG2 });
  text(ctx, names[1].toUpperCase(), 24, C.RED, W - 40, 40, { anchor: "topright", shadow: C.INK_BG2 });
  note(ctx, nice(AVATARES[avatars[0]].nombre), C.WHITE, 40, 72, { size: 24 });
  note(ctx, nice(AVATARES[avatars[1]].nombre), C.WHITE, W - 40, 72, { size: 24, anchor: "topright" });
}

export function drawReady(ctx, ui, st) {
  backdrop(ctx);
  versus(ctx, st.avatars, st.names);
  text(ctx, "¿LISTOS?", 40, C.WHITE, W / 2, 170, { anchor: "center", shadow: C.INK_BG2 });
  const chip = (x, ok, label) => {
    panel(ctx, x - 90, 210, 180, 40, ok ? C.GOOD : C.INK_PANEL, ok ? C.WHITE : C.INK_LINE);
    text(ctx, ok ? "LISTO" : label, 16, ok ? C.INK_BG2 : C.MUTED, x, 230, { anchor: "center" });
  };
  chip(W / 2 - 100, st.me, "TU");
  chip(W / 2 + 100, st.opp, "RIVAL");
  if (!st.me) button(ctx, ui, W / 2 - 170, 280, 340, 70, "¡LISTO!", "ready", { focus: true, size: 24 });
  note(ctx, st.me ? "Esperando a tu rival..." : "o levanta los dos brazos", C.MUTED, W / 2, 372, { anchor: "center", size: 24 });
  note(ctx, `Modo ${C.PARTY_MODES[st.mode]?.label || ""} · ${nice(ARENAS[st.arena].nombre)}`, C.WHITE, W / 2, 400, { anchor: "center", size: 24 });
  footer(ctx, "ESPACIO / TOCA LISTO");
}

export function drawVs(ctx, st) {
  backdrop(ctx);
  const k = Math.min(1, st.anim / 0.6);
  blit(ctx, IMG.arena[st.arena], 0, 0, W, H, false, 0.35);
  fill(ctx, C.INK_BG, 0, 0, W, H, 0.45);
  versus(ctx, st.avatars, st.names, k);
  const s = 1 + 0.4 * Math.max(0, 1 - k * 2);
  text(ctx, "VS", Math.round(64 * s), C.RED_DK, W / 2 + 6, H / 2 + 6, { anchor: "center" });
  text(ctx, "VS", Math.round(64 * s), C.ELECTRIC, W / 2, H / 2, { anchor: "center" });
  const sp = [SPECIALS[st.avatars[0]], SPECIALS[st.avatars[1]]];
  text(ctx, sp[0].name, 8, C.ELECTRIC, 40, 104);
  text(ctx, sp[1].name, 8, C.RED, W - 40, 104, { anchor: "topright" });
  footer(ctx, `${(C.PARTY_MODES[st.mode]?.label || "").toUpperCase()} · ${ARENAS[st.arena].nombre}`);
}

export function drawRoundResult(ctx, txt, color, sub) {
  fill(ctx, C.INK_BG2, 0, H / 2 - 70, W, 140, 0.75);
  fill(ctx, color, 0, H / 2 - 70, W, PX * 2);
  fill(ctx, color, 0, H / 2 + 70 - PX * 2, W, PX * 2);
  text(ctx, txt, 40, color, W / 2, H / 2 - 14, { anchor: "center", shadow: C.INK_BG2 });
  if (sub) text(ctx, sub, 16, C.WHITE, W / 2, H / 2 + 32, { anchor: "center", shadow: C.INK_BG2 });
}

export function drawKO(ctx, k) {
  const s = 1 + 0.6 * Math.max(0, 1 - k * 4);
  text(ctx, "K.O.", Math.round(96 * s), C.RED_DK, W / 2 + 8, H / 2 + 8, { anchor: "center" });
  text(ctx, "K.O.", Math.round(96 * s), C.RED, W / 2, H / 2, { anchor: "center" });
}

export function drawMatchEnd(ctx, ui, st) {
  backdrop(ctx);
  const sum = st.summary;
  const win = sum.winner;
  const [txt, col] = win === "me" ? ["¡GANASTE!", C.ELECTRIC] : win === "opp" ? ["PERDISTE", C.RED] : ["EMPATE", C.WHITE];
  const champ = win === "opp" ? st.avatars[1] : st.avatars[0];
  blit(ctx, IMG.bust[champ], win === "opp" ? W - 268 : -20, H - 384 - 44, 288, 384, win === "opp");
  text(ctx, txt, 40, col, W / 2, 50, { anchor: "center", shadow: C.INK_BG2 });
  text(ctx, `${sum.wins.me} - ${sum.wins.opp}`, 24, C.WHITE, W / 2, 96, { anchor: "center", shadow: C.INK_BG2 });
  if (win !== "draw") blit(ctx, IMG.icon.trofeo, W / 2 - 16, 116, 32, 32);
  const rows = [["GOLPES", "hits"], ["DAÑO", "dmg"], ["COMBO MAX", "max_combo"], ["PERFECTS", "perfects"],
                ["COUNTERS", "counters"], ["ESPECIALES", "supers"]];
  const x0 = W / 2 - 200;
  panel(ctx, x0, 156, 400, 188, C.INK_PANEL, C.INK_LINE);
  text(ctx, fitStr(ctx, st.names[0].toUpperCase(), 8, 84), 8, C.ELECTRIC, x0 + 250, 170, { anchor: "midtop" });
  text(ctx, fitStr(ctx, st.names[1].toUpperCase(), 8, 84), 8, C.RED, x0 + 340, 170, { anchor: "midtop" });
  rows.forEach(([lbl, k], i) => {
    const y = 192 + i * 24;
    text(ctx, lbl, 8, C.MUTED, x0 + 20, y);
    text(ctx, String(sum.stats.me[k]), 8, C.WHITE, x0 + 250, y, { anchor: "midtop" });
    text(ctx, String(sum.stats.opp[k]), 8, C.WHITE, x0 + 340, y, { anchor: "midtop" });
  });
  const by = 360;
  button(ctx, ui, W / 2 - 200, by, 196, 52, "REVANCHA", "rematch", { focus: st.sel === 0, size: 16, id: 0 });
  button(ctx, ui, W / 2 + 4, by, 196, 52, st.clipLabel || "CLIP DEL KO", "clip", { focus: st.sel === 1, size: 8, id: 1, accent: C.GOOD });
  button(ctx, ui, W / 2 - 200, by + 60, 400, 36, "SALIR", "back", { focus: st.sel === 2, size: 8, id: 2, fill: C.INK_BG });
  if (st.oppWantsRematch) note(ctx, "Tu rival quiere la revancha", C.ELECTRIC, W / 2, by - 14, { anchor: "center", size: 24 });
}

// ============================================================ táctil en pelea
/** Botones táctiles (modo DEDOS). Devuelve sus zonas "hold". */
export function drawTouchPad(ctx, ui, pressed, superReady = false, anim = 0) {
  const btn = (x, y, w, h, label, act, col = C.WHITE, dim = false) => {
    const on = pressed.has(act);
    ctx.save();
    ctx.globalAlpha = on ? 0.9 : dim ? 0.25 : 0.55;
    panel(ctx, x, y, w, h, on ? col : C.INK_BG2, col);
    ctx.restore();
    text(ctx, label, label.length > 2 ? 8 : 16, on ? C.INK_BG2 : col, x + w / 2, y + h / 2, { anchor: "center" });
    ui.zone(x, y, w, h, `hold:${act}`);
  };
  const y = H - 112;
  btn(12, y, 92, 92, "<", "left");
  btn(112, y, 92, 92, ">", "right");
  btn(W - 316, y, 92, 92, "PUÑO", "punch", C.ELECTRIC);
  btn(W - 216, y, 92, 92, "PATADA", "kick", C.ORANGE);
  btn(W - 116, y, 104, 92, "GUARDIA", "guard", C.CYAN);
  const lit = superReady && pulse(anim, 3) > 0.5;
  btn(W - 116, y - 66, 104, 56, "ESPECIAL", "special", lit ? C.ELECTRIC : C.RED, !superReady);
}

/** Botón de pausa (abre "¿salir?"): imprescindible en el celular, sin tecla ESC. */
export function drawPauseButton(ctx, ui) {
  const w = 44, h = 32, x = W / 2 - w / 2, y = H - h - 8;
  ctx.save();
  ctx.globalAlpha = 0.6;
  panel(ctx, x, y, w, h, C.INK_BG2, C.INK_LINE);
  ctx.restore();
  fill(ctx, C.WHITE, x + 15, y + 9, 4, 14);
  fill(ctx, C.WHITE, x + 25, y + 9, 4, 14);
  ui.zone(x - 8, y - 8, w + 16, h + 16, "pause");
}

export function drawQuitOverlay(ctx, ui) {
  fill(ctx, [0, 0, 0], 0, 0, W, H, 0.65);
  panel(ctx, W / 2 - 240, H / 2 - 90, 480, 180, C.INK_PANEL, C.RED);
  text(ctx, "¿SALIR DE LA PELEA?", 24, C.WHITE, W / 2, H / 2 - 52, { anchor: "center", shadow: C.INK_BG2 });
  button(ctx, ui, W / 2 - 220, H / 2, 210, 60, "SALIR", "quit:yes", { size: 16, accent: C.RED, focus: true });
  button(ctx, ui, W / 2 + 10, H / 2, 210, 60, "SEGUIR", "quit:no", { size: 16 });
}

export { textW, border, triangle };
