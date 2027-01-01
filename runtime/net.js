// Connections of the apps: each one is a WebSocket to a relay, which opens the real one. The runtime says where to in the first
// bytes, as to an HTTP proxy (CONNECT). What an app encrypts stays encrypted up to the server that it talks to.
'use strict';
function openNet({ url, bytes, ring }) {
  const AGAIN = -11, REFUSED = 111, RESET = 104, FULL = 1 << 20;
  const all = new Map(); let last = 0, rang = false, waiting = 0;
  const bell = () => { rang = true; ring(); };
  return {
    open() {
      const s = { ws: null, up: false, over: false, err: 0, parts: [], size: 0 };
      all.set(++last, s);
      try { s.ws = new WebSocket(url); } catch { s.over = true; s.err = REFUSED; bell(); return last; }
      s.ws.binaryType = 'arraybuffer';
      s.ws.onopen = () => { s.up = true; bell(); };
      s.ws.onmessage = e => { if (typeof e.data === 'string') { s.over = true; bell(); return; } if (e.data.byteLength) { s.parts.push(new Uint8Array(e.data)); s.size += e.data.byteLength; bell(); } };
      s.ws.onclose = e => { if (!s.up) s.err = REFUSED; else if (!e.wasClean && !s.over) s.err = RESET; s.over = s.gone = true; bell(); };
      return last;
    },
    send(h, p, n) {
      const s = all.get(h); if (!s) return -9;
      if (s.gone) return -(s.err || 32);
      if (!s.up) return AGAIN;
      if (s.ws.bufferedAmount > FULL) { waiting ||= setInterval(() => { if ([...all.values()].some(x => x.ws && x.ws.bufferedAmount > FULL)) return; clearInterval(waiting); waiting = 0; bell(); }, 10); return AGAIN; }
      s.ws.send(bytes(p, n).slice());
      return n;
    },
    recv(h, p, n, peek) {
      const s = all.get(h); if (!s) return -9;
      if (!s.size) return s.err ? -s.err : s.over ? 0 : AGAIN;
      let at = 0, i = 0;
      while (at < n && i < s.parts.length) { const b = s.parts[i], k = Math.min(n - at, b.length); bytes(p + at, k).set(b.subarray(0, k)); at += k; if (peek) i++; else if (k === b.length) s.parts.shift(); else s.parts[0] = b.subarray(k); }
      if (!peek) s.size -= at;
      return at;
    },
    ready(h) { const s = all.get(h); if (!s) return 0x20; if (!s.up && !s.over) return 0; return (s.size || s.over ? 1 : 0) | (!s.gone && s.ws.bufferedAmount <= FULL ? 4 : 0) | (s.over ? 0x2000 : 0) | (s.gone ? 0x10 : 0) | (s.err ? 8 : 0); },
    avail: h => all.get(h)?.size ?? 0,
    error: h => all.get(h)?.err ?? 9,
    // nothing more will come from the app; what the server says still arrives
    shut(h) { const s = all.get(h); if (s?.up && !s.gone) s.ws.send('end'); },
    close(h) { const s = all.get(h); if (!s) return; all.delete(h); if (s.ws) { s.ws.onopen = s.ws.onmessage = s.ws.onclose = null; s.ws.close(); } },
    rang() { const r = rang; rang = false; return +r; },
    end() { clearInterval(waiting); for (const h of [...all.keys()]) this.close(h); },
  };
}
