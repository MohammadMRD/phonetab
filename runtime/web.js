// Web pages of the apps: the engine is a browser that the server of this page starts on its computer, and the pipe to it is a
// WebSocket. The runtime writes DevTools messages into it, each with a zero byte at its end, and reads the answers.
'use strict';
function openWeb({ url, bytes, ring }) {
  const all = new Map(); let last = 0, there = null;
  return {
    // asked once; the runtime waits for the answer
    there() {
      if (there === null) try { const x = new XMLHttpRequest(); x.open('GET', url, false); x.send(); there = x.status === 204; } catch { there = false; }
      return +there;
    },
    open(q) {
      const s = { ws: null, wait: [], parts: [], gone: false };
      all.set(++last, s);
      try { s.ws = new WebSocket(url.replace(/^http/, 'ws') + '?' + encodeURI(q)); } catch { s.gone = true; return last; }
      s.ws.binaryType = 'arraybuffer';
      s.ws.onopen = () => { for (const b of s.wait) s.ws.send(b); s.wait = null; };
      s.ws.onmessage = e => { s.parts.push(new Uint8Array(e.data)); ring(); };
      s.ws.onclose = () => { s.gone = true; ring(); };
      return last;
    },
    write(h, p, n) {
      const s = all.get(h); if (!s || s.gone) return 0;
      const b = bytes(p, n).slice();
      if (s.wait) s.wait.push(b); else s.ws.send(b);
      return n;
    },
    read(h, p, n) {
      const s = all.get(h); if (!s) return -1;
      let at = 0;
      while (at < n && s.parts.length) { const b = s.parts[0], k = Math.min(n - at, b.length); bytes(p + at, k).set(b.subarray(0, k)); at += k; if (k === b.length) s.parts.shift(); else s.parts[0] = b.subarray(k); }
      return at || (s.gone ? -1 : 0);
    },
    // what was written to an open one still goes out before it closes
    close(h) { const s = all.get(h); if (!s) return; all.delete(h); if (s.ws) { s.ws.onopen = s.ws.onmessage = s.ws.onclose = null; s.ws.close(); } },
    end() { for (const h of [...all.keys()]) this.close(h); },
  };
}
