// net.js — NetClient del navegador: mismo protocolo que net.py contra el
// relay (sala de 2, reenvía solo al otro). Compatible con clientes de
// escritorio en la misma sala.
//  - 'seq' (arranca aleatorio) + 't' en cada evento; 'pos' es estado
//    reemplazable; el video (PAJ1) va binario a su propio ritmo.
//  - ?sid= para reanudar el MISMO slot si el Wi-Fi parpadea; al reconectar
//    se reenvían los eventos fiables recientes (el rival dedupea por seq).
//  - El 'pong' se responde aquí (no en el loop del juego).
//  - LoopbackHub: relay EN MEMORIA con la misma semántica, para pelear contra
//    la CPU usando exactamente el mismo código de juego que online.
import { CONFIG as C } from "./data.js";

export const RESEND_TYPES = new Set(["hit", "reset", "rematch", "ready", "sel", "flow"]);
const nowMs = () => Math.floor(performance.now());

function randomSid() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c]));
}

export function roomUrl(server, room) {
  const base = server.replace(/\/+$/, "");
  return `${base}/ws/${encodeURIComponent(room)}`;
}

export class NetClient {
  /** decodeVideo: async (ArrayBuffer) -> frame | null */
  constructor(url, decodeVideo) {
    this.url = url;
    this.decodeVideo = decodeVideo;
    this.sessionId = randomSid();
    this.reconnects = 0;
    this.role = null;
    this.players = 0;
    this.connected = false;
    this.lastError = null;
    this.bytesIn = 0; this.bytesOut = 0;
    this._in = [];
    this._video = null; this._videoNew = false; this._decoding = false; this._pendingVideo = null;
    this._seq = Math.floor(Math.random() * (1 << 30));
    this._sent = [];            // [t, text] fiables recientes (para reenviar)
    this._queue = [];           // fiables pendientes mientras no hay socket
    this._pos = null;
    this._outVideo = null;
    this._ws = null;
    this._stop = false;
    this._failures = 0;
    this._hadSession = false;
    this._flushScheduled = false;
  }

  start() { this._connect(); return this; }

  _connect() {
    if (this._stop) return;
    const u = new URL(this.url);
    u.searchParams.set("sid", this.sessionId);
    let ws;
    try {
      ws = new WebSocket(u.toString());
    } catch (e) {
      this._scheduleRetry(String(e));
      return;
    }
    ws.binaryType = "arraybuffer";
    this._ws = ws;
    const openTimer = setTimeout(() => { if (ws.readyState === 0) ws.close(); }, 6000);
    ws.onopen = () => {
      clearTimeout(openTimer);
      this._failures = 0;
      if (this._hadSession) {
        this.reconnects += 1;
        const cutoff = performance.now() - C.NET_RESEND_SECS * 1000;
        const recent = this._sent.filter(([t]) => t >= cutoff).map(([, x]) => x);
        this._sent = [];
        this._queue = [...recent, ...this._queue];
      }
      this._hadSession = true;
      this._flush();
    };
    ws.onmessage = (m) => this._onMessage(m.data);
    ws.onerror = () => {};
    ws.onclose = (ev) => {
      clearTimeout(openTimer);
      if (this._ws === ws) this._ws = null;
      if (this._stop) return;
      this._markDisconnected(ev.reason || `cerrado (${ev.code})`);
      this._scheduleRetry();
    };
  }

  _scheduleRetry() {
    this._failures += 1;
    const delay = Math.min(C.NET_RETRY_MAX, C.NET_RETRY_MIN * 2 ** Math.max(0, this._failures - 1));
    setTimeout(() => this._connect(), delay * 1000 * (0.8 + Math.random() * 0.4));
  }

  _markDisconnected(reason) {
    if (this.connected || this.players) this._in.push({ type: "_status", connected: false, error: reason });
    this.lastError = reason;
    this.connected = false;
    this.players = 0;
  }

  _onMessage(data) {
    if (typeof data !== "string") {
      this.bytesIn += data.byteLength;
      this._offerIncomingVideo(data);
      return;
    }
    this.bytesIn += data.length;
    let d;
    try { d = JSON.parse(data); } catch { return; }
    const t = d.type;
    if (t === "ping") { this._sendNow({ type: "pong", pt: d.pt }); return; }
    if (t === "welcome") this.role = d.role;
    else if (t === "players") this.players = d.count ?? this.players;
    this._in.push(d);
    if (t === "players" && !this.connected) {
      this.connected = true;
      this._in.push({ type: "_status", connected: true });
    }
  }

  // Solo se decodifica el frame más nuevo; si llegan varios mientras se
  // decodifica uno, los intermedios se descartan (como el relay).
  _offerIncomingVideo(buf) {
    if (this._decoding) { this._pendingVideo = buf; return; }
    this._decoding = true;
    Promise.resolve(this.decodeVideo ? this.decodeVideo(buf) : buf).then((frame) => {
      if (frame) { this._video = frame; this._videoNew = true; }
    }).finally(() => {
      this._decoding = false;
      const next = this._pendingVideo;
      this._pendingVideo = null;
      if (next) this._offerIncomingVideo(next);
    });
  }

  // ---------------- API del juego ----------------
  sendEvent(obj) {
    const ev = { ...obj };
    if (ev.seq === undefined) ev.seq = ++this._seq;
    if (ev.t === undefined) ev.t = nowMs();
    if (ev.type === "pos") { this._pos = ev; this._scheduleFlush(); return; }
    this._queue.push(JSON.stringify(ev));
    this._scheduleFlush();
  }

  sendVideo(bytes) {
    if (!bytes || bytes.length > C.MAX_MSG_BYTES) return;
    this._outVideo = bytes;
    this._scheduleFlush();
  }

  pollEvents() { const out = this._in; this._in = []; return out; }

  takeLatestVideo() {
    if (!this._videoNew) return null;
    this._videoNew = false;
    return this._video;
  }

  stop() {
    this._stop = true;
    this.connected = false;
    if (this._ws) { try { this._ws.close(1000, "bye"); } catch {} }
    this._ws = null;
  }

  _sendNow(obj) {
    const ws = this._ws;
    if (ws && ws.readyState === 1) {
      const s = JSON.stringify(obj);
      this.bytesOut += s.length;
      ws.send(s);
    }
  }

  _scheduleFlush() {
    if (this._flushScheduled) return;
    this._flushScheduled = true;
    queueMicrotask(() => { this._flushScheduled = false; this._flush(); });
  }

  // Orden: acciones fiables -> última posición -> último frame de video.
  // Si el buffer del socket está lleno (Wi-Fi lento), el video se salta.
  _flush() {
    const ws = this._ws;
    if (!ws || ws.readyState !== 1) return;
    while (this._queue.length) {
      const text = this._queue.shift();
      let type = null;
      try { type = JSON.parse(text).type; } catch {}
      if (RESEND_TYPES.has(type)) {
        this._sent.push([performance.now(), text]);
        if (this._sent.length > 64) this._sent.shift();
      }
      ws.send(text);
      this.bytesOut += text.length;
    }
    if (this._pos) {
      const s = JSON.stringify(this._pos);
      this._pos = null;
      ws.send(s);
      this.bytesOut += s.length;
    }
    if (this._outVideo) {
      if (ws.bufferedAmount < 256 * 1024) {
        ws.send(this._outVideo);
        this.bytesOut += this._outVideo.length;
      }
      this._outVideo = null;
    }
  }
}

// ============================================================================
// LOOPBACK: relay en memoria (misma semántica que server.py) para la CPU
// ============================================================================
class LoopbackPeer {
  constructor(hub, role) {
    this.hub = hub; this.role = role; this.players = 0; this.connected = false;
    this._in = []; this._video = null; this._videoNew = false; this._seq = Math.floor(Math.random() * 1e6);
    this.reconnects = 0; this.lastError = null;
  }
  sendEvent(obj) {
    const ev = { ...obj };
    if (ev.seq === undefined) ev.seq = ++this._seq;
    if (ev.t === undefined) ev.t = nowMs();
    if (ev.type === "ping") {           // el relay real no contesta: lo hace el otro cliente
      this.hub.deliver(this, { type: "pong", pt: ev.pt }, true);
      return;
    }
    this.hub.deliver(this, ev);
  }
  sendVideo(frame) { this.hub.deliverVideo(this, frame); }
  pollEvents() { const o = this._in; this._in = []; return o; }
  takeLatestVideo() { if (!this._videoNew) return null; this._videoNew = false; return this._video; }
  stop() { this.hub.leave(this); }
}

export class LoopbackHub {
  constructor() { this.peers = []; }
  join() {
    const role = this.peers.some((p) => p.role === "P1") ? "P2" : "P1";
    const p = new LoopbackPeer(this, role);
    this.peers.push(p);
    p._in.push({ type: "welcome", role, resumed: false });
    this._broadcastPlayers();
    return p;
  }
  leave(p) {
    this.peers = this.peers.filter((x) => x !== p);
    this._broadcastPlayers();
  }
  _broadcastPlayers() {
    for (const p of this.peers) {
      p.players = this.peers.length;
      p._in.push({ type: "players", count: this.peers.length });
      if (!p.connected) { p.connected = true; p._in.push({ type: "_status", connected: true }); }
    }
  }
  deliver(from, ev, toSelf = false) {
    // copia profunda: igual que pasar por JSON en el cable
    const copy = JSON.parse(JSON.stringify(ev));
    for (const p of this.peers) if ((p === from) === toSelf) p._in.push(copy);
  }
  deliverVideo(from, frame) {
    for (const p of this.peers) if (p !== from) { p._video = frame; p._videoNew = true; }
  }
}
