// gfx.js — helpers de dibujo pixel art sobre Canvas 2D (equivalente web de
// theme.py + pixel.py) y carga de assets/fuentes. Lienzo lógico 960x540.
import { CONFIG as C, ARENA_IDS, AVATAR_IDS } from "./data.js";

export const W = C.SCENE_W, H = C.SCENE_H, PX = C.PX;
const ASSET_BASE = new URL("../assets/", import.meta.url).href;

export const rgb = (c, a = 1) => (a >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`);
export const lerpC = (a, b, k) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k));
export const shade = (c, k) => c.map((v) => Math.round(v * k));
export const pulse = (now, hz = 2) => 0.5 + 0.5 * Math.sin(now * hz * Math.PI);
export const blink = (now, hz = C.TITLE_BLINK_HZ) => Math.floor(now * hz) % 2 === 0;

// ---------------------------------------------------------------- fuentes
export const FONT_PIXEL = "PeleapPixel", FONT_BODY = "PeleapBody";
export async function loadFonts() {
  const faces = [
    new FontFace(FONT_PIXEL, `url(${ASSET_BASE}fonts/PressStart2P-Regular.ttf)`),
    new FontFace(FONT_BODY, `url(${ASSET_BASE}fonts/VT323-Regular.ttf)`),
  ];
  await Promise.all(faces.map(async (f) => { try { document.fonts.add(await f.load()); } catch {} }));
}

// Press Start 2P solo es nítida en múltiplos de 8 (como theme.font)
const snap8 = (s) => Math.max(8, Math.round(s / 8) * 8);

/**
 * Texto con ancla estilo pygame.Rect. opts: {anchor, shadow, alpha, body,
 * spacing}. Devuelve {x,y,w,h} del texto dibujado.
 */
export function text(ctx, s, size, color, x, y, opts = {}) {
  s = String(s);
  const body = !!opts.body;
  const px = body ? size : snap8(size);
  ctx.font = `${px}px ${body ? FONT_BODY : FONT_PIXEL}`;
  ctx.textBaseline = "top";
  const spacing = opts.spacing || 0;
  let w = ctx.measureText(s).width + spacing * Math.max(0, s.length - 1);
  const h = body ? Math.round(px * 0.72) : px;
  const a = opts.anchor || "topleft";
  let x0 = x, y0 = y;
  if (a.includes("right")) x0 = x - w;
  else if (a === "center" || a === "midtop" || a === "midbottom") x0 = x - w / 2;
  if (a.includes("bottom")) y0 = y - h;
  else if (a === "center" || a === "midleft" || a === "midright") y0 = y - h / 2;
  const yOff = body ? -Math.round(px * 0.14) : 0;   // VT323 tiene aire arriba
  const draw = (col, dx, dy) => {
    ctx.fillStyle = rgb(col, opts.alpha ?? 1);
    if (!spacing) ctx.fillText(s, Math.round(x0 + dx), Math.round(y0 + dy + yOff));
    else {
      let cx = x0 + dx;
      for (const ch of s) {
        ctx.fillText(ch, Math.round(cx), Math.round(y0 + dy + yOff));
        cx += ctx.measureText(ch).width + spacing;
      }
    }
  };
  if (opts.shadow) {
    const off = Math.max(2, Math.floor(px / 26));
    draw(opts.shadow, off, off);
  }
  draw(color, 0, 0);
  return { x: x0, y: y0, w, h, right: x0 + w, bottom: y0 + h };
}

export function textW(ctx, s, size, body = false) {
  ctx.font = `${body ? size : snap8(size)}px ${body ? FONT_BODY : FONT_PIXEL}`;
  return ctx.measureText(String(s)).width;
}

/** Recorta ``s`` (con "…") para que quepa en ``maxW`` px con la fuente pixel. */
export function fitStr(ctx, s, size, maxW) {
  s = String(s);
  if (textW(ctx, s, size) <= maxW) return s;
  while (s.length > 1 && textW(ctx, s + ".", size) > maxW) s = s.slice(0, -1);
  return s + ".";
}

export const note = (ctx, s, color, x, y, opts = {}) =>
  text(ctx, s, opts.size || C.FONT_SIZE_BODY, color, x, y, { shadow: C.INK_BG2, ...opts, body: true });

export function wrap(s, maxChars) {
  const lines = [];
  let cur = "";
  for (const word of String(s).split(/\s+/)) {
    if (cur && cur.length + 1 + word.length > maxChars) { lines.push(cur); cur = word; }
    else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------- formas
export function fill(ctx, color, x, y, w, h, a = 1) {
  ctx.fillStyle = rgb(color, a);
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

export function rect(ctx, color, x, y, w, h, t = PX) {
  fill(ctx, color, x, y, w, t); fill(ctx, color, x, y + h - t, w, t);
  fill(ctx, color, x, y, t, h); fill(ctx, color, x + w - t, y, t, h);
}

function borderNotched(ctx, color, x, y, w, h, px, n) {
  const x2 = x + w, y2 = y + h;
  fill(ctx, color, x + n, y, w - 2 * n, px);
  fill(ctx, color, x + n, y2 - px, w - 2 * n, px);
  fill(ctx, color, x, y + n, px, h - 2 * n);
  fill(ctx, color, x2 - px, y + n, px, h - 2 * n);
  for (let i = 0; i < n / px; i++) {
    const s = i * px;
    fill(ctx, color, x + n - s - px, y + s, px, px);
    fill(ctx, color, x2 - n + s, y + s, px, px);
    fill(ctx, color, x + n - s - px, y2 - s - px, px, px);
    fill(ctx, color, x2 - n + s, y2 - s - px, px, px);
  }
}

/** Panel arcade: relleno + borde grueso + esquinas recortadas. */
export function panel(ctx, x, y, w, h, fillC = C.INK_PANEL, border = C.INK_LINE, notch = true, px = PX) {
  const n = notch ? px * 2 : 0;
  if (n) { fill(ctx, fillC, x + n, y, w - 2 * n, h); fill(ctx, fillC, x, y + n, w, h - 2 * n); }
  else fill(ctx, fillC, x, y, w, h);
  borderNotched(ctx, border, x, y, w, h, px, n);
}

export function border(ctx, x, y, w, h, color, notch = true, px = PX) {
  borderNotched(ctx, color, x, y, w, h, px, notch ? px * 2 : 0);
}

/** Barra por SEGMENTOS (vida/energía), como pixel.segmented_bar. */
export function segBar(ctx, x, y, w, h, frac, color, o = {}) {
  const segs = o.segs ?? 10, gap = PX;
  fill(ctx, o.back ?? C.INK_BG2, x, y, w, h);
  const segW = (w - gap * (segs - 1)) / segs;
  frac = Math.max(0, Math.min(1, frac));
  const pendHi = Math.max(0, Math.min(1, frac + Math.max(0, o.pending ?? 0)));
  for (let i = 0; i < segs; i++) {
    const a = i / segs, b = (i + 1) / segs;
    let sx = x + i * (segW + gap);
    if (o.rtl) sx = x + w - segW - i * (segW + gap);
    if (frac >= b - 1e-9) fill(ctx, color, sx, y, segW, h);
    else if (frac > a) {
      const pw = Math.max(1, segW * ((frac - a) / (b - a)));
      const pxx = o.rtl ? sx + segW - pw : sx;
      fill(ctx, color, pxx, y, pw, h);
      if (pendHi > frac && o.pendingColor) fill(ctx, o.pendingColor, o.rtl ? sx : pxx + pw, y, segW - pw, h);
    } else if (pendHi > a && o.pendingColor) fill(ctx, o.pendingColor, sx, y, segW, h);
  }
  rect(ctx, o.border ?? C.WHITE, x, y, w, h, PX);
}

export function triangle(ctx, cx, cy, color, dir, size = PX * 4) {
  const steps = size / PX, fwd = dir === "right" || dir === "down" ? 1 : -1;
  for (let i = 0; i < steps; i++) {
    const span = (steps - i) * PX * 2 - PX;
    const along = (i - Math.floor(steps / 2)) * PX * fwd - (fwd < 0 ? PX : 0);
    if (dir === "left" || dir === "right") fill(ctx, color, cx + along, cy - span / 2, PX, span);
    else fill(ctx, color, cx - span / 2, cy + along, span, PX);
  }
}

export function rule(ctx, cx, y, w, color, seg = PX * 4, gap = PX * 2) {
  let x = cx - w / 2;
  const end = cx + w / 2;
  while (x < end) { fill(ctx, color, x, y, Math.min(seg, end - x), PX); x += seg + gap; }
}

export function heading(ctx, title, color = C.WHITE, y = 34) {
  const r = text(ctx, title, C.FONT_SIZE_MED, color, W / 2, y, { anchor: "center", shadow: C.INK_BG2 });
  rule(ctx, W / 2, r.bottom + 8, r.w, C.ELECTRIC);
  return r;
}

export function backdrop(ctx) { fill(ctx, C.INK_BG, 0, 0, W, H); }

/** Texto que se parte en dos líneas si no cabe (pixel.label_fit). */
export function labelFit(ctx, s, size, color, cx, cy, maxW, shadow = C.INK_BG2) {
  if (textW(ctx, s, size) <= maxW || !s.includes(" ")) {
    return text(ctx, s, size, color, cx, cy, { anchor: "center", shadow });
  }
  const mid = s.length / 2;
  let cut = -1;
  for (let i = 0; i < s.length; i++) if (s[i] === " " && (cut < 0 || Math.abs(i - mid) < Math.abs(cut - mid))) cut = i;
  text(ctx, s.slice(0, cut), size, color, cx, cy - size / 2 - 2, { anchor: "center", shadow });
  return text(ctx, s.slice(cut + 1), size, color, cx, cy + size / 2 + 2, { anchor: "center", shadow });
}

// ---------------------------------------------------------------- imágenes
export const IMG = { arena: {}, thumb: {}, bust: {}, head: {}, icon: {}, face: {} };

function loadImage(url) {
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
  });
}

export const ICONS = ["camara", "iron", "jaguar", "normal", "sudden", "trofeo", "turbo"];

/** Pasos de precarga [(etiqueta, fn async)] para la pantalla de arranque. */
export function preloadSteps(ARENAS, AVATARES) {
  const nice = (caps) => caps.toLowerCase().split(" ").map((w, i) =>
    i && ["de", "del", "la", "el", "y"].includes(w) ? w : w[0].toUpperCase() + w.slice(1)).join(" ");
  const steps = [];
  for (const aid of ARENA_IDS) {
    steps.push([`arena · ${nice(ARENAS[aid].nombre)}`, async () => {
      IMG.arena[aid] = await loadImage(`${ASSET_BASE}arenas/${aid}/bg.png`);
      IMG.thumb[aid] = await loadImage(`${ASSET_BASE}arenas/${aid}/thumb.png`);
    }]);
  }
  for (const cid of AVATAR_IDS) {
    steps.push([`leyenda · ${nice(AVATARES[cid].nombre)}`, async () => {
      IMG.bust[cid] = await loadImage(`${ASSET_BASE}characters/${cid}/bust.png`);
      IMG.head[cid] = await loadImage(`${ASSET_BASE}characters/${cid}/head.png`);
      IMG.face[cid] = bustFace(IMG.bust[cid]);
    }]);
  }
  steps.push(["iconos", async () => {
    await Promise.all(ICONS.map(async (n) => { IMG.icon[n] = await loadImage(`${ASSET_BASE}icons/${n}.png`); }));
  }]);
  return steps;
}

/** Recorte cuadrado de la cara desde el busto (como assets.bust_face). */
function bustFace(bust, crop = 40) {
  if (!bust) return null;
  const bw = bust.width, bh = bust.height;
  const c = document.createElement("canvas");
  c.width = bw; c.height = bh;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(bust, 0, 0);
  const d = x.getImageData(0, 0, bw, bh).data;
  const op = (xx, yy) => d[(yy * bw + xx) * 4 + 3] > 127;
  let top = 0;
  outer: for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) if (op(xx, yy)) { top = yy; break outer; }
  let sum = 0, n = 0;
  for (let xx = 0; xx < bw; xx++) for (let yy = top; yy < Math.min(bh, top + crop); yy++) if (op(xx, yy)) { sum += xx; n++; }
  const cx = n ? Math.floor(sum / n) : bw / 2;
  const x0 = Math.max(0, Math.min(bw - crop, cx - crop / 2)), y0 = Math.max(0, Math.min(bh - crop, top));
  const f = document.createElement("canvas");
  f.width = crop; f.height = crop;
  f.getContext("2d").drawImage(bust, x0, y0, crop, crop, 0, 0, crop, crop);
  return f;
}

/** drawImage nearest (pixel nítido) con espejo opcional. */
export function blit(ctx, img, x, y, w, h, flip = false, alpha = 1) {
  if (!img) return;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (alpha < 1) ctx.globalAlpha = alpha;
  if (flip) { ctx.translate(Math.round(x + w), Math.round(y)); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, w, h); }
  else ctx.drawImage(img, Math.round(x), Math.round(y), w, h);
  ctx.restore();
}

// ---------------------------------------------------------------- botones
/**
 * Registro de zonas tocables por frame: la pantalla dibuja y declara sus
 * botones; main.js resuelve toques/clics contra el último frame.
 */
export class UI {
  constructor() { this.zones = []; this.hover = null; }
  begin() { this.zones = []; }
  zone(x, y, w, h, action, id = null) { this.zones.push({ x, y, w, h, action, id }); }
  hit(x, y) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) return z;
    }
    return null;
  }
}

/** Botón arcade grande (táctil + teclado). */
export function button(ctx, ui, x, y, w, h, label, action, o = {}) {
  const on = !!o.focus;
  const accent = o.accent || C.ELECTRIC;
  panel(ctx, x, y, w, h, on ? accent : (o.fill || C.INK_PANEL), on ? C.WHITE : (o.border || C.INK_LINE));
  const size = o.size || C.FONT_SIZE_SMALL;
  if (o.sub) {
    text(ctx, label, size, on ? C.INK_BG2 : C.WHITE, x + w / 2, y + h / 2 - 10, { anchor: "center" });
    note(ctx, o.sub, on ? C.INK_BG : C.MUTED, x + w / 2, y + h / 2 + 14, { anchor: "center", size: 24, shadow: null });
  } else {
    text(ctx, label, size, on ? C.INK_BG2 : C.WHITE, x + w / 2, y + h / 2, { anchor: "center" });
  }
  if (o.icon && IMG.icon[o.icon]) blit(ctx, IMG.icon[o.icon], x + 14, y + h / 2 - 16, 32, 32);
  ui?.zone(x, y, w, h, action, o.id);
}
