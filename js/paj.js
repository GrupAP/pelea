// paj.js — contenedor de video "PAJ1" (el mismo del juego de escritorio,
// vision.encode_cut / decode_cut):
//   "PAJ1" + uint32 BE len(jpeg) + JPEG(color) + PNG(alfa, gris)
// El color de cámara comprime bien en JPEG; el alfa es un blob suave que PNG
// comprime de lujo. Con 32 niveles de alfa (como el Python) + filtro "Up".
// Interoperable en ambos sentidos con clientes de escritorio.

const MAGIC = [0x50, 0x41, 0x4a, 0x31]; // "PAJ1"

// ---------------------------------------------------------------- PNG gris
let CRC_TABLE = null;
function crc32(bytes, crc = 0xffffffff) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  // CRC sobre tipo + datos
  dv.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

async function zlib(bytes) {
  // CompressionStream("deflate") = formato zlib (RFC 1950), lo que pide PNG.
  const cs = new CompressionStream("deflate");
  const stream = new Blob([bytes]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Codifica un canal de 8 bits (w*h) como PNG en escala de grises. */
export async function encodeGrayPng(gray, w, h) {
  // filtro "Up" (2) por fila: el alfa varía poco entre filas -> muchos ceros
  const raw = new Uint8Array((w + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w + 1);
    raw[o] = 2;
    const row = y * w, prev = (y - 1) * w;
    for (let x = 0; x < w; x++) {
      raw[o + 1 + x] = (gray[row + x] - (y ? gray[prev + x] : 0)) & 0xff;
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
                 chunk("IHDR", ihdr), chunk("IDAT", await zlib(raw)), chunk("IEND", new Uint8Array(0))];
  return concat(parts);
}

export function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// 32 niveles de alfa, igual que vision._ALPHA_32_LEVELS (round(linspace(0,255,32)))
export const ALPHA_LUT = (() => {
  const levels = Array.from({ length: 32 }, (_, i) => Math.round((i * 255) / 31));
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let best = 0;
    for (let i = 1; i < 32; i++) if (Math.abs(v - levels[i]) < Math.abs(v - levels[best])) best = i;
    lut[v] = levels[best];
  }
  return lut;
})();

// ---------------------------------------------------------------- encode
/**
 * colorCanvas: canvas (w x h) con el COLOR del recorte (fondo incluido).
 * alpha: Uint8Array w*h (0..255). Devuelve Uint8Array PAJ1 o null.
 */
export async function encodePaj(colorCanvas, alpha, w, h, quality = 0.8) {
  let jpgBlob;
  if (colorCanvas.convertToBlob) {
    jpgBlob = await colorCanvas.convertToBlob({ type: "image/jpeg", quality });
  } else {
    jpgBlob = await new Promise((res) => colorCanvas.toBlob(res, "image/jpeg", quality));
  }
  if (!jpgBlob) return null;
  const jpg = new Uint8Array(await jpgBlob.arrayBuffer());
  const q = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) q[i] = ALPHA_LUT[alpha[i]];
  const png = await encodeGrayPng(q, w, h);
  const head = new Uint8Array(8);
  head.set(MAGIC, 0);
  new DataView(head.buffer).setUint32(4, jpg.length);
  return concat([head, jpg, png]);
}

// ---------------------------------------------------------------- decode
function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

/**
 * bytes PAJ1 (o PNG plano de clientes viejos) -> canvas RGBA, o null.
 * Datos malformados nunca revientan (como decode_cut).
 */
export async function decodePaj(buf) {
  try {
    const data = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (data.length >= 8 && MAGIC.every((b, i) => data[i] === b)) {
      const n = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(4);
      if (n <= 0 || 8 + n > data.length) return null;
      const [rgb, alf] = await Promise.all([
        createImageBitmap(new Blob([data.subarray(8, 8 + n)], { type: "image/jpeg" })),
        createImageBitmap(new Blob([data.subarray(8 + n)], { type: "image/png" })),
      ]);
      if (rgb.width !== alf.width || rgb.height !== alf.height) return null;
      const w = rgb.width, h = rgb.height;
      const c = makeCanvas(w, h);
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(alf, 0, 0);
      const a = ctx.getImageData(0, 0, w, h).data;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(rgb, 0, 0);
      const img = ctx.getImageData(0, 0, w, h);
      const d = img.data;
      for (let i = 3; i < d.length; i += 4) d[i] = a[i - 3];
      ctx.putImageData(img, 0, 0);
      rgb.close?.(); alf.close?.();
      return c;
    }
    const bmp = await createImageBitmap(new Blob([data], { type: "image/png" }));
    const c = makeCanvas(bmp.width, bmp.height);
    c.getContext("2d").drawImage(bmp, 0, 0);
    bmp.close?.();
    return c;
  } catch {
    return null;
  }
}
