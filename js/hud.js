// hud.js — HUD arcade (equivalente web de hud.py): placas con retrato,
// vida SEGMENTADA con daño pendiente, energía/especial, pips, timer,
// banners, combos, chispas, números de daño, cuenta regresiva, niebla.
import { CONFIG as C, STATUS_LABELS } from "./data.js";
import { W, H, PX, IMG, rgb, fill, rect, text, segBar, panel, blit, pulse, lerpC, note } from "./gfx.js";

const BAR_W = 340, BAR_H = 26, BAR_X = 74, BAR_Y = 26, ENERGY_H = 10, NAME_Y = 4, PORTRAIT = 44;

function portrait(ctx, x, y, name, color, avatar, flip) {
  fill(ctx, C.INK_BG2, x, y, PORTRAIT, PORTRAIT);
  fill(ctx, C.INK_PANEL2, x + PX * 2, y + PX * 2, PORTRAIT - PX * 4, PORTRAIT - PX * 4);
  const face = IMG.face[avatar];
  if (face) blit(ctx, face, x + PX * 2, y + PX * 2, PORTRAIT - PX * 4, PORTRAIT - PX * 4, flip);
  else text(ctx, (name[0] || "?").toUpperCase(), 24, color, x + PORTRAIT / 2, y + PORTRAIT / 2, { anchor: "center" });
  rect(ctx, color, x, y, PORTRAIT, PORTRAIT, PX);
}

export function playerPlate(ctx, left, name, hp, pending, energy, roundsWon, superReady, color, now, avatar) {
  hp = Math.max(0, Math.min(C.MAX_HP, hp));
  pending = Math.max(0, Math.min(C.MAX_HP - hp, pending));
  const x = left ? BAR_X : W - BAR_X - BAR_W, y = BAR_Y;
  portrait(ctx, left ? x - PORTRAIT - 6 : x + BAR_W + 6, y - 6, name, color, avatar, !left);
  segBar(ctx, x, y, BAR_W, BAR_H, hp / C.MAX_HP, color,
         { pending: pending / C.MAX_HP, pendingColor: C.RED_DK, rtl: !left });
  fill(ctx, [255, 255, 255], x + PX, y + PX, BAR_W - PX * 2, PX);
  const ey = y + BAR_H + 6;
  const ecol = superReady ? lerpC(C.ELECTRIC, C.WHITE, pulse(now, 8)) : C.ELECTRIC;
  segBar(ctx, x, ey, BAR_W, ENERGY_H, Math.max(0, Math.min(1, energy / C.ENERGY_MAX)), ecol,
         { border: C.MUTED_DK, rtl: !left });
  if (superReady) {
    const cx = x + (left ? BAR_W - 40 : 40);
    fill(ctx, C.ELECTRIC, cx - 40, ey + ENERGY_H + 4, 80, 16);
    text(ctx, "ESPECIAL", 8, C.INK_BG2, cx, ey + ENERGY_H + 12, { anchor: "center" });
  }
  text(ctx, name.toUpperCase(), 16, C.WHITE, x + (left ? 0 : BAR_W), NAME_Y,
       { anchor: left ? "topleft" : "topright", shadow: C.INK_BG2 });
  for (let i = 0; i < C.ROUNDS_TO_WIN; i++) {
    const cx = left ? x + BAR_W - 12 - i * 24 : x + 12 + i * 24, cy = NAME_Y + 10;
    const won = i < roundsWon, u = PX;
    const col = won ? C.ELECTRIC : C.INK_PANEL2;
    [1, 3, 5, 3, 1].forEach((w, k) => fill(ctx, col, cx - (w * u) / 2, cy + (k - 2) * u, w * u, u));
    fill(ctx, won ? C.WHITE : C.MUTED_DK, cx - u / 2, cy - 3 * u, u, u);
  }
}

export function scoreboard(ctx, roundNo, timeLeft) {
  const pw = 132, ph = 72, x = W / 2 - pw / 2, y = 16;
  panel(ctx, x, y, pw, ph, C.INK_PANEL, C.WHITE);
  const secs = Math.max(0, Math.ceil(timeLeft));
  const low = secs <= 10;
  const col = low && Math.floor(timeLeft * 2) % 2 === 0 ? C.RED : C.WHITE;
  text(ctx, String(secs).padStart(2, "0"), 40, col, W / 2, y + 10, { anchor: "midtop", shadow: C.INK_BG2 });
  text(ctx, `ROUND ${roundNo}`, 8, C.ELECTRIC, W / 2, y + ph - 16, { anchor: "midtop" });
}

export function connIndicator(ctx, conn, rtt) {
  const [label, col, bars] = conn || ["", C.MUTED, 0];
  if (!label) return;
  const txt = rtt !== null && rtt !== undefined ? `${label} ${Math.round(rtt)}MS` : label;
  const r = text(ctx, txt, 8, col, W - 14, H - 8, { anchor: "bottomright", shadow: C.INK_BG2 });
  const bx = r.x - 48;
  for (let i = 0; i < 4; i++) {
    const h = 4 + i * 3;
    fill(ctx, i < bars ? col : C.INK_PANEL2, bx + i * 10, H - 8 - h, 6, h);
  }
}

export function banner(ctx, s, color, age01, subtitle = null, y = null) {
  age01 = Math.max(0, Math.min(1, age01));
  const scale = 1 + 0.35 * Math.max(0, 1 - age01 * 7);
  const alpha = age01 < 0.7 ? 1 : 1 - (age01 - 0.7) / 0.3;
  const cy = y ?? Math.floor(H * 0.62);
  const size = Math.round(C.FONT_SIZE_BIG * scale);
  const bandH = size + (subtitle ? 36 : 14);
  const by = cy - bandH / 2 + (subtitle ? 10 : 0);
  fill(ctx, C.INK_BG2, 0, by, W, bandH, (150 / 255) * alpha);
  fill(ctx, color, 0, by, W, PX, alpha * 0.9);
  fill(ctx, color, 0, by + bandH - PX, W, PX, alpha * 0.9);
  text(ctx, s, size, C.INK_BG2, W / 2 + 3, cy + 3, { anchor: "center", alpha });
  const r = text(ctx, s, size, color, W / 2, cy, { anchor: "center", alpha });
  if (subtitle) text(ctx, subtitle, 16, C.WHITE, W / 2, r.bottom + 4, { anchor: "midtop", alpha, shadow: C.INK_BG2 });
}

export function combo(ctx, left, count, age01 = 0) {
  if (count < 2) return;
  const x = left ? 96 : W - 96, y = Math.floor(H * 0.36);
  const pop = 1 + 0.4 * Math.max(0, 1 - age01 * 10);
  text(ctx, String(count), Math.round(C.FONT_SIZE_BIG * pop), C.ELECTRIC, x, y, { anchor: "midbottom", shadow: C.INK_BG2 });
  fill(ctx, C.ELECTRIC, x - 29, y + 2, 58, 18);
  text(ctx, "HITS", 8, C.INK_BG2, x, y + 11, { anchor: "center" });
}

export function sparks(ctx, items, now) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const s of items) {
    const span = Math.max(1e-3, s.until - s.born);
    const age = Math.max(0, Math.min(1, (now - s.born) / span));
    const R = (s.big ? 26 : 16) * (0.4 + age);
    const a = 1 - age;
    const spokes = s.big ? 10 : 8;
    ctx.strokeStyle = rgb(s.color || C.SPARK, a);
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < spokes; i++) {
      const ang = (Math.PI * 2 * i) / spokes;
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + Math.cos(ang) * R, s.y + Math.sin(ang) * R);
    }
    ctx.stroke();
    ctx.fillStyle = rgb(C.WHITE, a);
    ctx.beginPath(); ctx.arc(s.x, s.y, Math.max(2, R * 0.35), 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

export function floaters(ctx, items, now) {
  for (const f of items) {
    const life = f.life || C.FLOATER_SECS;
    const age = Math.max(0, Math.min(1, 1 - (f.until - now) / life));
    text(ctx, f.text, f.size || 24, f.color || C.WHITE, f.x, f.y - 42 * age,
         { anchor: "center", alpha: 1 - age * age, shadow: C.INK_BG2 });
  }
}

export function hitFlash(ctx, k, color = C.RED) {
  k = Math.max(0, Math.min(1, k));
  if (k <= 0) return;
  fill(ctx, color, 0, 0, W, H, (50 / 255) * k);
  const t = Math.max(4, 16 * k);
  ctx.strokeStyle = rgb(color, (200 / 255) * k);
  ctx.lineWidth = t;
  ctx.strokeRect(t / 2, t / 2, W - t, H - t);
}

export function countdown(ctx, s, scale = 1) {
  const size = Math.round(C.FONT_SIZE_HUGE * scale);
  const fight = s === "FIGHT!";
  const col = fight ? C.WHITE : C.ELECTRIC;
  fill(ctx, C.INK_BG2, 0, H / 2 - 75, W, 150, 140 / 255);
  fill(ctx, col, 0, H / 2 - 75, W, PX * 2, 220 / 255);
  fill(ctx, col, 0, H / 2 + 75 - PX * 2, W, PX * 2, 220 / 255);
  text(ctx, s, size, fight ? C.RED : C.INK_BG2, W / 2 + 6, H / 2 + 6, { anchor: "center", spacing: 2 });
  text(ctx, s, size, col, W / 2, H / 2, { anchor: "center", spacing: 2 });
}

export function blockTag(ctx, xf, perfect = false) {
  text(ctx, perfect ? "PERFECT" : "BLOCK", 16, perfect ? C.WHITE : C.ELECTRIC,
       W * xf, C.FLOOR_Y - C.FIGHTER_H - 8, { anchor: "midbottom", shadow: C.INK_BG2 });
}

const DEBUFFS = new Set(["stun", "guard", "fog"]);
export function statusTags(ctx, xf, statuses, blocking = false) {
  let y = C.FLOOR_Y - C.FIGHTER_H - 8 - (blocking ? 24 : 0);
  for (const n of statuses) {
    text(ctx, STATUS_LABELS[n] || n, 8, DEBUFFS.has(n) ? C.RED : C.ELECTRIC, W * xf, y,
         { anchor: "midbottom", shadow: C.INK_BG2 });
    y -= 14;
  }
}

let fogTile = null;
export function fog(ctx, now, rivalX) {
  if (!fogTile) {
    fogTile = document.createElement("canvas");
    fogTile.width = W + PX * 8; fogTile.height = H;
    const f = fogTile.getContext("2d");
    f.fillStyle = "rgba(172,165,155,0.47)"; f.fillRect(0, 0, fogTile.width, H);
    f.fillStyle = "rgba(234,228,214,0.59)";
    for (let y = 0; y < H; y += PX) for (let x = ((y / PX) % 2) * PX; x < fogTile.width; x += PX * 2) f.fillRect(x, y, PX, PX);
  }
  const dx = ((Math.floor(now * 12) % (PX * 8)) + PX * 8) % (PX * 8);
  const half = 170, band = PX * 4;
  const clips = [[rivalX - half, half * 2, 1]];
  for (const [k, a] of [[1, 150 / 255], [2, 70 / 255]]) {
    clips.push([rivalX - half - k * band, band, a]);
    clips.push([rivalX + half + (k - 1) * band, band, a]);
  }
  for (const [x, w, a] of clips) {
    ctx.save();
    ctx.beginPath(); ctx.rect(x, 0, w, H); ctx.clip();
    ctx.globalAlpha = a;
    ctx.drawImage(fogTile, -dx, 0);
    ctx.restore();
  }
}

export function status(ctx, s, color = C.WHITE) {
  text(ctx, s, 24, color, W / 2, H / 2, { anchor: "center", shadow: C.INK_BG2 });
}

export function toast(ctx, s, color = C.ELECTRIC, y = H - 22) {
  ctx.font = "16px PeleapPixel";
  const tw = ctx.measureText(s).width;
  const x = W / 2 - (tw + 24) / 2, h = 28;
  fill(ctx, C.INK_BG2, x, y - h, tw + 24, h, 220 / 255);
  rect(ctx, color, x, y - h, tw + 24, h, PX);
  text(ctx, s, 16, color, W / 2, y - h / 2, { anchor: "center" });
}

export function debug(ctx, pts, ohb, mhb, det) {
  ctx.lineWidth = 2;
  if (mhb) { ctx.strokeStyle = rgb(C.P1_COLOR); ctx.strokeRect(mhb[0], mhb[1], mhb[2] - mhb[0], mhb[3] - mhb[1]); }
  if (ohb) { ctx.strokeStyle = rgb(C.P2_COLOR); ctx.strokeRect(ohb[0], ohb[1], ohb[2] - ohb[0], ohb[3] - ohb[1]); }
  for (const p of Object.values(pts || {})) {
    const touch = ohb && p[0] >= ohb[0] && p[0] <= ohb[2] && p[1] >= ohb[1] && p[1] <= ohb[3];
    ctx.strokeStyle = rgb(touch ? C.SPARK : C.RED);
    ctx.beginPath(); ctx.arc(p[0], p[1], 10, 0, Math.PI * 2); ctx.stroke();
  }
  let yy = H - 110;
  for (const n of ["PUNCH_R", "PUNCH_L", "KICK_R", "KICK_L"]) {
    const d = det?.[n];
    if (d) note(ctx, `${n} v=${d.v} spd=${d.spd} armed=${+d.armed} fast=${+d.fast}`, C.GOOD, W - 430, yy, { size: 20 });
    yy += 20;
  }
}
