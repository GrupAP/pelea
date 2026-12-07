// scene.js — arena por capas + silueta del jugador con tratamiento pixel
// (equivalente web de scene.py). Solo dibuja; la geometría sale de
// combat.cutoutRect, así las hitboxes coinciden con lo que se ve.
import { CONFIG as C, ARENAS, AVATARES } from "./data.js";
import { W, H, IMG, rgb, fill, text, blit, pulse, shade } from "./gfx.js";
import { cutoutRect } from "./logic/combat.js";

const HUD_SHADE = [[0, 72, 150], [72, 84, 100], [84, 96, 50]];
const JAGUAR_TORCHES = [[50, 308], [908, 308]];

/** Halo aditivo (como scene._radial con BLEND_RGB_ADD). */
export function glow(ctx, cx, cy, r, color, alpha) {
  if (r <= 0) return;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  const k = alpha / 255;
  g.addColorStop(0, rgb(color, k));
  g.addColorStop(0.5, rgb(color, k * 0.25));
  g.addColorStop(1, rgb(color, 0));
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = g;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
}

function animLuciernagas(ctx, now) {
  for (let i = 0; i < 10; i++) {
    const x = W * 0.5 + Math.sin(now * (0.3 + i * 0.07) + i * 2.4) * W * 0.42;
    const y = H * 0.55 + Math.cos(now * (0.4 + i * 0.05) + i * 1.7) * H * 0.2;
    const b = pulse(now * 2 + i, 3.0);
    if (b > 0.35) glow(ctx, x, y, 7, [255, 220, 90], 160 * b);
  }
  for (const [tx, ty] of JAGUAR_TORCHES) {
    const fl = pulse(now * 7 + tx, 9.0);
    glow(ctx, tx, ty, 26 + fl * 10, [255, 170, 50], 120);
  }
}

function animVhs(ctx, now) {
  const y = Math.floor((now * 40) % (H + 120)) - 60;
  fill(ctx, [255, 255, 255], 0, y, W, 26, 0.04);
  const k = Math.floor(now * 9);
  if (((Math.imul(k, 2654435761) >>> 0) & 0xff) > 215) fill(ctx, [200, 200, 220], 0, (k * 37) % H, W, 1);
}

function tagEntorno(ctx) {
  const x = W - 246, y = 96;
  fill(ctx, [0, 0, 0], x, y, 236, 24);
  ctx.strokeStyle = rgb(C.RED); ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, 234, 22);
  blit(ctx, IMG.icon.camara, x + 6, y + 4, 16, 16);
  text(ctx, "TU ENTORNO EN PANTALLA", 8, C.WHITE, x + 30, y + 8);
}

/** Pinta la arena. camBg: canvas del entorno real (arena "casa") o null. */
export function drawArena(ctx, arenaId, now, camBg = null) {
  const aid = ARENAS[arenaId] ? arenaId : C.ARENA_DEFAULT;
  const a = ARENAS[aid];
  if (a.camara && camBg) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // mosaico grueso + oscurecido (CAM_BG_PIXEL / CAM_BG_DARKEN)
    const sw = 120, sh = 68;
    if (!drawArena._m) { drawArena._m = document.createElement("canvas"); drawArena._m.width = sw; drawArena._m.height = sh; }
    const m = drawArena._m.getContext("2d");
    m.drawImage(camBg, 0, 0, sw, sh);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(drawArena._m, 0, 0, W, H);
    ctx.restore();
    fill(ctx, [0, 0, 0], 0, 0, W, H, 0.45);
    animVhs(ctx, now);
    tagEntorno(ctx);
  } else {
    const bg = IMG.arena[aid];
    if (bg) blit(ctx, bg, 0, 0, W, H);
    else fill(ctx, C.INK_BG, 0, 0, W, H);
    if (a.anim === "luciernagas") animLuciernagas(ctx, now);
    else if (a.anim === "vhs") animVhs(ctx, now);
  }
  for (const [y1, y2, al] of HUD_SHADE) fill(ctx, C.INK_BG, 0, y1, W, y2 - y1, al / 255);
  return C.FLOOR_Y;
}

// ---------------------------------------------------------------- peleador
const BLOCK = 4;   // tamaño del píxel del cuerpo (assets.AVATARES[*].pixel)
const layerCache = new WeakMap();

function mk(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w); c.height = Math.max(1, h);
  return c;
}

/**
 * Capas del peleador a resolución de BLOQUE (1 bloque = 4 px de escena):
 * contorno de color + luz de borde + cuerpo pixelado + tinte, más la
 * silueta blanca para el destello de golpe. Se cachean por recorte.
 */
function layers(cut, nw, flip, accent) {
  const key = `${nw}|${flip}|${accent.join(",")}`;
  let per = layerCache.get(cut);
  if (per && per.key === key) return per.lay;
  const bw = Math.max(1, Math.round(nw / BLOCK)), bh = Math.round(C.FIGHTER_H / BLOCK);
  // cuerpo a resolución de bloque, alfa duro (pixel art)
  const body = mk(bw, bh);
  const bctx = body.getContext("2d", { willReadFrequently: true });
  bctx.imageSmoothingEnabled = true;
  bctx.save();
  if (flip) { bctx.translate(bw, 0); bctx.scale(-1, 1); }
  bctx.drawImage(cut, 0, 0, bw, bh);
  bctx.restore();
  const img = bctx.getImageData(0, 0, bw, bh);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 128 ? 255 : 0;
  bctx.putImageData(img, 0, 0);
  // silueta sólida de un color
  const solid = (col) => {
    const s = mk(bw, bh);
    const x = s.getContext("2d");
    x.drawImage(body, 0, 0);
    x.globalCompositeOperation = "source-in";
    x.fillStyle = rgb(col); x.fillRect(0, 0, bw, bh);
    return s;
  };
  const edge = solid(shade(accent, 0.9));
  const white = solid(C.WHITE);
  const L = mk(bw + 2, bh + 2);
  const l = L.getContext("2d");
  for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) l.drawImage(edge, 1 + dx, 1 + dy);
  l.globalAlpha = C.RIM_ALPHA / 255;
  l.drawImage(white, 0, 0);
  l.globalAlpha = 1;
  // cuerpo + tinte del jugador (solo sobre el cuerpo)
  const tinted = mk(bw, bh);
  const t = tinted.getContext("2d");
  t.drawImage(body, 0, 0);
  t.globalCompositeOperation = "source-atop";
  t.fillStyle = rgb(accent, C.SIL_TINT_ALPHA / 255);
  t.fillRect(0, 0, bw, bh);
  l.drawImage(tinted, 1, 1);
  const lay = { L, body, white, bw, bh };
  layerCache.set(cut, { key, lay });
  return lay;
}

/**
 * Pega un peleador. cutWH: (w,h) lógico del recorte (geometría de combate);
 * cut: canvas RGBA. head: [x, y, anchoCara] en pantalla o null.
 */
export function pasteFighter(ctx, cut, cutWH, xf, accent, o = {}) {
  if (!cut) return;
  const [x1, y1, x2, y2] = cutoutRect(cutWH, xf);
  const nw = x2 - x1, nh = y2 - y1;
  const cx = (x1 + x2) / 2;
  const lay = layers(cut, nw, !!o.flip, accent);
  const sx = nw / lay.bw, sy = nh / lay.bh;

  // sombra en el suelo
  ctx.save();
  ctx.fillStyle = rgb(C.SHADOW, C.SHADOW_ALPHA / 255);
  ctx.beginPath();
  ctx.ellipse(cx, y2, nw * 0.45, Math.max(3, nw * C.SHADOW_SQUASH * 0.5), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (o.glow > 0) glow(ctx, cx, y2 - nh * 0.06, nw * 0.6, C.ELECTRIC, 70 * o.glow);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (o.ghost) ctx.globalAlpha = 110 / 255;
  ctx.drawImage(lay.L, x1 - sx, y1 - sy, (lay.bw + 2) * sx, (lay.bh + 2) * sy);
  ctx.restore();

  // pieza de cabeza de la leyenda sobre la cara real
  const av = AVATARES[o.avatar];
  const headImg = av && IMG.head[o.avatar];
  if (headImg) {
    let head = o.head;
    if (!head) head = [cx, y1 + nh * 0.09, nh * 0.10];
    const [hx, hy, faceW] = head;
    const scale = Math.max(1, Math.round(faceW / av.head_w));
    let [ax, ay] = av.anchor;
    if (o.flip) ax = headImg.width - 1 - ax;
    blit(ctx, headImg, hx - ax * scale, hy - ay * scale, headImg.width * scale, headImg.height * scale,
         !!o.flip, o.ghost ? 110 / 255 : 1);
  }

  if (o.hit > 0) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = (C.HITSIL_ALPHA / 255) * Math.min(1, o.hit);
    ctx.drawImage(lay.white, x1, y1, nw, nh);
    ctx.restore();
  }
}
