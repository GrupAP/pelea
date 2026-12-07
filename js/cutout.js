// cutout.js — del fotograma + máscara de persona al recorte que se dibuja y
// se envía. Mismo criterio que vision.make_cutout (umbral 0.5, margen 10 px)
// y encode_cut (tope CUT_MAX_W x CUT_MAX_H).
import { CONFIG as C } from "./data.js";
import { encodePaj } from "./paj.js";

export function canvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, w); c.height = Math.max(1, h);
  return c;
}

/** bbox de mask>thresh con margen (como cv2.boundingRect + pad). */
export function maskBBox(mask, w, h, pad = 10, thresh = 0.5) {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y += 2) {            // paso 2: el borde exacto no importa
    const row = y * w;
    for (let x = 0; x < w; x += 2) {
      if (mask[row + x] > thresh) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  // vision.make_cutout: x2 = min(w, bx + bw - 1 + pad)
  return [Math.max(0, minX - pad), Math.max(0, minY - pad),
          Math.min(w, maxX + 1 + pad), Math.min(h, maxY + 1 + pad)];
}

/**
 * Construye el recorte reducido (<= CUT_MAX) desde el fotograma.
 * frame: canvas del fotograma (ya espejado); mask: Float32Array fw*fh 0..1
 * (o función alphaAt(x,y) para el títere). Devuelve {cut, color, alpha, ow, oh}.
 */
export function buildCut(frame, crop, mask, fw) {
  const [x1, y1, x2, y2] = crop;
  const cw = x2 - x1, ch = y2 - y1;
  const s = Math.min(C.CUT_MAX_W / cw, C.CUT_MAX_H / ch, 1.0);
  const ow = Math.max(1, Math.floor(cw * s)), oh = Math.max(1, Math.floor(ch * s));
  const color = canvas(ow, oh);
  const cctx = color.getContext("2d", { willReadFrequently: true });
  cctx.imageSmoothingEnabled = true;
  cctx.drawImage(frame, x1, y1, cw, ch, 0, 0, ow, oh);
  const img = cctx.getImageData(0, 0, ow, oh);
  const alpha = new Uint8Array(ow * oh);
  const d = img.data;
  if (mask) {
    const sx = cw / ow, sy = ch / oh;
    for (let y = 0; y < oh; y++) {
      const my = Math.min(y2 - 1, Math.floor(y1 + (y + 0.5) * sy)) * fw;
      for (let x = 0; x < ow; x++) {
        const mx = Math.min(x2 - 1, Math.floor(x1 + (x + 0.5) * sx));
        const v = mask[my + mx];
        const a = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
        alpha[y * ow + x] = a;
      }
    }
  } else {
    for (let i = 0, j = 3; i < alpha.length; i++, j += 4) alpha[i] = d[j];
  }
  const cut = canvas(ow, oh);
  const out = new ImageData(new Uint8ClampedArray(d), ow, oh);
  for (let i = 0, j = 3; i < alpha.length; i++, j += 4) out.data[j] = alpha[i];
  cut.getContext("2d").putImageData(out, 0, 0);
  return { cut, color, alpha, ow, oh };
}

/** PAJ1 del recorte reducido (asíncrono). */
export function encodeCut(built) {
  return encodePaj(built.color, built.alpha, built.ow, built.oh, C.JPEG_QUALITY / 100);
}
