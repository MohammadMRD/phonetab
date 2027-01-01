// The device runs in here, away from the page's thread. One instance of the
// WebAssembly module is one running app. Starting another app throws the
// instance away, with all its memory, and starts from nothing.
'use strict';
importScripts('gl.js', 'net.js', 'web.js');
// Is `relaxed_madd` rounded once here, as ARM's own is? The standard leaves that to the processor. (1 + e)² - (1 + 2e) is e², or nothing if the product was rounded.
const fused = () => { try { const e = 2 ** -12; return new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0,1,8,1,96,3,125,125,125,1,125,3,2,1,0,7,5,1,1,102,0,0,10,22,1,20,0,32,0,253,19,32,1,253,19,32,2,253,19,253,133,2,253,31,0,11]))).exports.f(1 + e, 1 + e, -(1 + 2 * e)) === e * e ? 1 : 0; } catch { return 0; } };
const APK = 100, STORE = 1000;   // sources below 100 are packs, then the user's APKs, then the store
const src = {}, sync = new FileReaderSync(), dec = new TextDecoder(), enc = new TextEncoder();
let spot = '', hears = false, eye = null, pane = null, moves = false, pad = '', gpu = null, net = null, web = null, film = null, heard = false, cfg, module, ex = null, mem, ctx, W, H, timer = 0, running = false, next = null, frames = 0, busy = 0, saved = 0, now_ = '';
const chan = new MessageChannel();
chan.port1.onmessage = () => { asked = false; loop(); };
// One turn comes, however many ask for it. Whoever has news does not work itself: what the page says would wait behind that, one piece of news for each turn.
let asked = false;
const soon = () => { if (!asked) { asked = true; chan.port2.postMessage(0); } };
// A finger goes to the device at once, with the moment when it was there: an app that is busy gets all of its way together, and still knows how fast it was.
const tell = m => ex.finger(m.who || 0, m.a, m.x, m.y, m.at ? m.at - performance.timeOrigin : performance.now());
const post = (m, t) => postMessage(m, t || []);
const bytes = (p, n) => new Uint8Array(mem.buffer, p, n);
const str = (p, n) => dec.decode(bytes(p, n).slice());
const put = s => { const b = enc.encode(s), p = ex.alloc(b.length || 1); bytes(p, b.length).set(b); return [p, b.length]; };

// ---- one device in this browser ----
// The claim is a lock that belongs to this worker and goes with it, however that ends. A second tab says so and waits: it goes on as soon as the first one is closed.
const only = () => new Promise(go => {
  const t = setTimeout(() => post({ taken: 1 }), 500);
  navigator.locks.request('tinydroid', () => { clearTimeout(t); go(); return new Promise(() => { }); })
    // somebody else has taken it away
    .catch(() => { if (running) save(); post({ taken: 1 }); close(); });
});

// ---- the user's storage: pieces of one file on disk, or of memory if the browser gives no disk ----
const EXT = 65536, ram = [], enough = 512;
let disk = null, metas = [], seq = 0, ids = STORE, extents = 0, free = [], limbo = [], meta = null, root = null;
function each(s, off, n, f) { for (let at = 0; at < n;) { const o = (off + at) % EXT, k = Math.min(n - at, EXT - o); f(s.ext[Math.floor((off + at) / EXT)], o, k, at); at += k; } }
const crc = b => { let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193); return h >>> 0; };
async function openDisk() {
  try {
    root = await navigator.storage.getDirectory();
    const open = async n => (await root.getFileHandle(n, { create: true })).createSyncAccessHandle();
    disk = await open('tinydroid.disk'); metas = [await open('tinydroid.meta0'), await open('tinydroid.meta1')];
    // the newer of the two directories that is complete
    for (const h of metas) {
      const n = h.getSize(); if (n < 16) continue;
      const b = new Uint8Array(n); h.read(b, { at: 0 });
      const [s, j, f, c] = new Uint32Array(b.buffer, 0, 4);
      if (16 + j + f !== n || crc(b.subarray(16)) !== c || s <= seq) continue;
      const t = JSON.parse(dec.decode(b.subarray(16, 16 + j)));
      if (t.v !== 1) continue;
      seq = s; ids = t.ids; extents = t.extents; free = t.free; meta = b.slice(16 + j);
      for (const k in src) if (+k >= STORE) delete src[k];
      for (const [k, size, ext] of t.files) src[k] = { size, ext };
    }
  } catch (e) { for (const h of [disk, ...metas]) h?.close(); disk = null; metas = []; meta = null; }
}
// The directory of all files. While apps take turns it goes to the disk only once a second: what was there before stays until then, so what is on the disk always fits together.
let owed = false;
function commit(b) {
  meta = b;
  knows = ++edition;
  owed = true;
  if (![...aside.values()].some(a => a.on)) toDisk();
}
function toDisk() {
  const b = meta;
  owed = false;
  free.push(...limbo); limbo = [];
  if (!disk) return;
  const files = Object.keys(src).filter(k => +k >= STORE).map(k => [+k, src[k].size, src[k].ext]);
  const j = enc.encode(JSON.stringify({ v: 1, ids, extents, free, files })), o = new Uint8Array(16 + j.length + b.length);
  o.set(j, 16); o.set(b, 16 + j.length);
  new Uint32Array(o.buffer, 0, 4).set([++seq, j.length, b.length, crc(o.subarray(16))]);
  try { disk.flush(); const h = metas[seq % 2]; h.truncate(0); h.write(o, { at: 0 }); h.flush(); } catch (e) { post({ event: 'full' }); }
}

// ---- the user's APKs ----
const apks = new Map();         // guest path -> source
let napk = APK;
const guest = n => '/data/app/' + (n.replace(/\.\w+$/, '').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'app') + n.slice(n.lastIndexOf('.')).toLowerCase();
// Packages with an app in several parts: the device unpacks them when the home screen starts, and then they are gone (tinydroid.Bundles).
const BUNDLE = /\.(xapk|apks|apkm)$/i;
let tidy = false;
let known = '', out = [];          // what is installed, as the page knows it; files that the page is to get
function sight(l) {
  for (const p of [...apks.keys()]) if (BUNDLE.test(p) && !l.includes(p.slice(10))) { delete src[apks.get(p)]; apks.delete(p); }
  const now = l.filter(n => n && !n.startsWith('.') && !BUNDLE.test(n)).map(n => '/data/app/' + n);
  if (known !== (known = now.join('\n'))) post({ installed: now });
}
function handOut(path) {
  const size = ex.out_size(...put(path)), parts = []; if (size < 0) return;
  for (let o = 0; o < size;) { const n = Math.min(1 << 20, size - o), p = ex.alloc(n), k = ex.out_read(...put(path), o, p, n); if (k > 0) parts.push(bytes(p, k).slice()); ex.dealloc(p, n); if (k <= 0) { post({ log: 'cannot read ' + path, prio: 6 }); return; } o += k; }
  post({ file: path.slice(path.lastIndexOf('/') + 1), blob: new Blob(parts) });
}
async function loadApks() {
  if (!root) return;
  try { const d = await root.getDirectoryHandle('apk', { create: true }); for await (const [n, h] of d.entries()) { if (!n.endsWith('.apk')) continue; const f = await h.getFile(); apks.set('/data/app/' + n, napk); src[napk++] = { size: f.size, blob: f }; } } catch { }
}
async function keepApk(path, file) {
  // copy it, so that it is still here next time
  if (!root) return;
  const n = path.slice(10);
  try {
    const d = await root.getDirectoryHandle('apk', { create: true }), h = await d.getFileHandle(n + '.part', { create: true }), a = await h.createSyncAccessHandle();
    try { for (let o = 0; o < file.size; o += 4 << 20) { if (!apks.has(path)) return; a.write(new Uint8Array(await file.slice(o, o + (4 << 20)).arrayBuffer()), { at: o }); } a.flush(); } finally { a.close(); }
    if (h.move) await h.move(n);
  } catch { }
}

// ---- what the runtime asks for ----
function grab(url) { const x = new XMLHttpRequest(); x.open('GET', url, false); x.responseType = 'arraybuffer'; x.send(); return x.response; }
function read(id, off, p, n) {
  let s = src[id];
  if (!s && id < APK && cfg.packs[id]) { const b = grab(cfg.packs[id].url); s = src[id] = { size: b.byteLength, buf: new Uint8Array(b) }; }   // rare: not fetched yet
  if (!s) { post({ log: 'a file that is still in use is gone: ' + id, prio: 6 }); return -1; }
  n = Math.min(n, s.size - off);
  if (n <= 0) return 0;
  if (s.ext) each(s, off, n, (e, o, k, at) => { if (disk) disk.read(bytes(p + at, k), { at: e * EXT + o }); else bytes(p + at, k).set(ram[e].subarray(o, o + k)); });
  else if (s.buf) bytes(p, n).set(s.buf.subarray(off, off + n));
  else bytes(p, n).set(new Uint8Array(sync.readAsArrayBuffer(s.blob.slice(off, off + n))));
  return n;
}
let turned = null;
const shape = (w, h) => { turned = null; if (ctx.canvas.width === w) return; ctx.canvas.width = w; ctx.canvas.height = h; post({ turned: [w, h] }); };
const env = {
  js_now: () => performance.now(),
  js_wall: () => Date.now(),
  js_random: (p, n) => { for (let i = 0; i < n; i += 65536) crypto.getRandomValues(bytes(p + i, Math.min(65536, n - i))); },
  js_log: (prio, p, n) => post({ log: str(p, n), prio }),
  js_event: (p, n) => {
    const e = str(p, n);
    // whoever is not in front opens nothing, and nobody sees its keyboard
    if (behind && !/^(cam |note |unnote |shake |stays |mic |crash |blue |exit )/.test(e)) { if (e.startsWith('turned ')) size = e.slice(7).split(' ').map(Number); return; }
    if (e.startsWith('stays ')) { stays = e === 'stays 1'; return; }
    if (e === 'home') next = ''; else if (e.startsWith('open ')) next = e.slice(5);
    // it was away, and cannot go on as if nothing had happened
    else if (e.startsWith('anew ')) { next = e.slice(5); keep = false; return; }
    else if (e.startsWith('removed ')) { const f = e.slice(8); drop(f); delete src[apks.get(f)]; apks.delete(f); root?.getDirectoryHandle('apk').then(d => d.removeEntry(f.slice(10))).catch(() => { }); }
    if (e.startsWith('mic ')) hears = e === 'mic 1';
    if (e.startsWith('sense ')) moves = e === 'sense 1';
    if (e.startsWith('cam ')) { look(e.slice(4).split(' ').map(Number)); return; }
    // what apps copy and notify about is nobody's business but the user's: it does not go into the log
    if (e.startsWith('blue ')) { post({ blue: e.slice(5) }); return; }
    if (e.startsWith('clip ')) { post({ clip: e.slice(5) }); return; }
    if (e.startsWith('note ')) { const note = e.slice(5).split('\n'); notes.add(note[0]); post({ note, behind }); return; }
    if (e.startsWith('unnote ')) { notes.delete(e.slice(7)); post({ unnote: e.slice(7) }); return; }
    if (e.startsWith('export ')) { out.push(e.slice(7)); return; }
    if (e.startsWith('apps ')) { sight(e.slice(5).split('\n')); return; }
    // the device was turned: the canvas follows with the next picture
    if (e.startsWith('turned ')) { turned = size = e.slice(7).split(' ').map(Number); return; }
    post({ event: e, at: performance.now() });
  },
  js_audio: (p, n) => { const d = new Int16Array(mem.buffer, p, n).slice(); if (d.some(v => v)) loud = performance.now(); post({ pcm: d }, [d.buffer]); },
  js_show: (p, x, y, w, h, last) => { if (behind) return; if (back && last) seen(); if (turned) shape(...turned); ctx.putImageData(new ImageData(new Uint8ClampedArray(mem.buffer, p, w * h * 4), w, h), x, y); frames += last; },
  js_read: read,
  js_size: id => src[id] ? src[id].size : 0,
  js_store_new: () => { src[ids] = { size: 0, ext: [] }; return ids++; },
  js_store_write: (id, off, p, n) => {
    const s = src[id];
    while (s.ext.length * EXT < off + n) s.ext.push(free.pop() ?? extents++);
    try { each(s, off, n, (e, o, k, at) => { if (disk) disk.write(bytes(p + at, k), { at: e * EXT + o }); else (ram[e] ||= new Uint8Array(EXT)).set(bytes(p + at, k), o); }); } catch { return -1; }
    s.size = Math.max(s.size, off + n);
    return n;
  },
  js_store_free: letGo,
  js_meta: p => { if (meta && p) bytes(p, meta.length).set(meta); return meta ? meta.length : 0; },
  js_gl_open: () => { if (cfg.gl === false) return 0; gpu ||= openGL({ buffer: () => mem.buffer, alloc: n => ex.alloc(n), free: (p, n) => ex.dealloc(p, n), log: s => post({ log: s, prio: 5 }) }); return gpu ? 1 : 0; },
  js_gl_create: () => gpu.create(), js_gl_destroy: c => gpu.destroy(c), js_gl_current: c => gpu.current(c), js_gl_window: (w, h) => gpu.window(w, h),
  // from the card to the card: the picture never comes into our memory
  js_gl_show: () => { if (behind) return; if (back) seen(); if (turned) shape(...turned); ctx.drawImage(gpu.canvas, 0, 0); frames++; },
  js_gl_find: (p, n) => gpu.find(str(p, n)), js_gl_call: (k, i, f) => gpu.call(k, i, f),
  js_blue: () => cfg.blue ? 1 : 0,
  js_mic: () => cfg.mic ? 1 : 0,
  js_cam: () => cfg.cam ? 1 : 0,
  js_quick: () => cfg.quick === false ? 0 : 1,
  js_fused: fused,
  js_film: filming, js_film_add: (p, n, stride, w, h, us) => film ? film.add(bytes(p, n), stride, w, h, us) : 0, js_film_next: () => film ? film.next() : -1, js_film_take: p => { const c = film.out.shift(); c.copyTo(bytes(p, c.byteLength)); return c.timestamp * 2 + (c.type === 'key' ? 1 : 0); }, js_film_end: now => film?.end(now),
  js_make: (p, n) => {
    try {
      const e = { m: mem, t: ex.__indirect_function_table }; for (const k in ex) if (k.startsWith('wj_')) e[k.slice(3)] = ex[k];
      // (one module may hold many functions: each module costs the browser much more than its code)
      const f = Object.values(new WebAssembly.Instance(new WebAssembly.Module(bytes(p, n).slice()), { e }).exports), at = e.t.grow(f.length);
      f.forEach((f, k) => e.t.set(at + k, f)); return at;
    } catch (x) { post({ log: 'translation: ' + x, prio: 6 }); return 0; }
  },
  js_net_on: () => net ? 1 : 0, js_net_open: () => net.open(), js_net_send: (h, p, n) => net.send(h, p, n), js_net_recv: (h, p, n, peek) => net.recv(h, p, n, peek), js_net_ready: h => net.ready(h), js_net_avail: h => net.avail(h), js_net_error: h => net.error(h), js_net_shut: h => net.shut(h), js_net_close: h => net.close(h), js_net_rang: () => net ? net.rang() : 0,
  js_web_there: () => web ? web.there() : 0, js_web_open: (p, n) => web.open(str(p, n)), js_web_write: (h, p, n) => web.write(h, p, n), js_web_read: (h, p, n) => web.read(h, p, n), js_web_close: h => web?.close(h),
  js_commit: (p, n) => commit(bytes(p, n).slice()),
  // (only what was left behind when the page was closed: later there may be apps that are put away, and have files without a name)
  js_keep: (p, n) => { if (tidy) return; tidy = true; const k = new Set(new Uint32Array(mem.buffer, p, n)); for (const i in src) if (+i >= STORE && !k.has(+i)) free_(+i); },
};

// ---- the camera ----
// An app wants pictures of the camera in front (1) or at the back (0), w x h as the sensor of a phone has them: that one lies on its side, so the picture is turned by
// `q` quarters against the clock. Or (-1) the app has taken the last picture, and the page may send the next. Or nobody looks any more.
function look([on, front, w, h, q]) {
  if (on < 0) { if (eye && !behind) post({ look: 1 }); return; }
  const was = eye;
  eye = on ? { front, w, h, q } : null;
  // (an app looks only while it is in front)
  if (!behind && was?.front !== eye?.front) post({ event: eye ? 'cam 1 ' + front : 'cam 0' });
}
// What the camera of the page sees, upright, becomes what that sensor sees: as much of the middle as fits.
function sensor(b) {
  const { w, h, q } = eye, k = q & 1 ? Math.max(h / b.width, w / b.height) : Math.max(w / b.width, h / b.height);
  if (pane?.canvas.width !== w || pane.canvas.height !== h) pane = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  pane.setTransform(1, 0, 0, 1, w / 2, h / 2); pane.rotate(-q * Math.PI / 2); pane.scale(k, k);
  pane.drawImage(b, -b.width / 2, -b.height / 2);
  return pane.getImageData(0, 0, w, h).data;
}

// ---- films ----
// An app makes one: the browser has an encoder for H.264, which works on its own and hands over pictures some time later. Whoever waits asks for them (tinydroid.Recorder).
function filming(w, h, bitrate, framerate) {
  if (!w) return self.VideoEncoder ? 1 : 0;
  film?.end(1); film = null;
  if (!self.VideoEncoder) return 0;
  const f = { out: [], bad: false, over: false, key: -1e9 };
  // the smallest level that this size fits into
  const n = w * h, level = n <= 414720 ? '1e' : n <= 921600 ? '1f' : '28';
  try {
    f.enc = new VideoEncoder({ output: c => f.out.push(c), error: e => { f.bad = true; post({ log: 'film: ' + e, prio: 6 }); } });
    f.enc.configure({ codec: 'avc1.42e0' + level, width: w, height: h, bitrate, framerate, latencyMode: 'realtime', avc: { format: 'annexb' } });
  } catch (e) { post({ log: 'film: ' + e, prio: 6 }); return 0; }
  f.add = (px, stride, codedWidth, codedHeight, timestamp) => {
    if (f.bad || f.over || f.enc.state !== 'configured' || f.enc.encodeQueueSize > 3) return 0;
    const v = new VideoFrame(px, { format: ['I420', 'NV12'][stride] ?? 'RGBX', codedWidth, codedHeight, timestamp, ...(stride > 1 && { layout: [{ offset: 0, stride }] }) }), keyFrame = timestamp - f.key >= 1e6;
    if (keyFrame) f.key = timestamp;
    try { f.enc.encode(v, { keyFrame }); } finally { v.close(); }
    return 1;
  };
  f.next = () => f.out.length ? f.out[0].byteLength : f.bad ? -2 : f.over ? -1 : 0;
  f.end = now => {
    if (now === 2) { f.key = -1e15; return; }
    if (now) { f.out.length = 0; f.over = true; if (f.enc.state !== 'closed') f.enc.close(); return; }
    // what it still has comes out first
    if (f.enc.state === 'configured') f.enc.flush().catch(() => { }).finally(() => { f.over = true; if (f.enc.state !== 'closed') f.enc.close(); }); else f.over = true;
  };
  film = f; return 1;
}

// ---- running ----
function save() { try { ex.save(); } catch (e) { post({ event: 'dead ' + e }); } saved = performance.now(); }
function loop() {
  clearTimeout(timer); timer = 0;
  if (!running) return;
  const t = performance.now();
  let d;
  try { d = ex.step(8); } catch (e) { stop(); post({ event: 'dead ' + (e.stack || e) }); return; }
  busy += performance.now() - t;
  for (const p of out.splice(0)) handOut(p);
  if (next !== null) { const n = next; next = null; save(); start(n, true); return; }
  if (d < 0) { save(); start(''); return; }
  if (d > 400 && t - saved > 6000) save();
  d = Math.min(d, others(d));
  if (d < 1) soon(); else timer = setTimeout(loop, Math.min(d, 1000));
}
// ---- apps that are put away ----
// Whoever opens another app finds this one as it was. It keeps its memory and its connections, and its files are stored. It does nothing meanwhile, unless it has a service that
// its user sees, a download, or sound: then it has a turn now and then. The home screen begins anew each time.
const aside = new Map(), MOST = 3, ROOM = 700 << 20;
let keep = true, back = false, leaving = 0, behind = '', wanted = '';
// what belongs to the app that has its turn: who it is, how big its screen is, the state of the files that it knows, its notifications, whether it goes on behind others, when it was heard
let who = {}, size = null, knows = 0, notes = new Set(), stays = false, loud = -1e9;
let edition = 0;                 // counts the states of the files
const hold = () => ({ who, ex, mem, gpu, net, web, film, hears, eye, moves, size, knows, notes, stays, loud });
const enter = a => { ({ who, ex, mem, gpu, net, web, film, hears, eye, moves, size, knows, notes, stays, loud } = a); };
const works = a => a.stays || performance.now() - a.loud < 1500;
const refresh = () => { if (knows !== edition) { ex.others(...put([...apks].map(a => a[0] + ' ' + a[1]).join('\n'))); knows = edition; } };
// Whoever is in the middle of something in a database that others use as well comes to its end first: they know nothing of his locks. (Not for ever: he may wait for somebody.)
function settle() { for (const t = performance.now(); ex.within() && performance.now() - t < 300;) if (ex.step(4) < 0) return; }
// Do something in the place of another app.
function within(path, f) {
  const a = aside.get(path), front = ex ? hold() : null, was = behind;
  if (front && running) { settle(); save(); }
  enter(a); behind = path; refresh();
  try { const r = f(); settle(); return r; } finally { ex.save(); Object.assign(a, hold()); behind = was; if (front) { enter(front); if (running) refresh(); } }
}
// A turn for those that go on behind the one in front, which has nothing to do for `idle` ms. Returns after how many ms the next one is due.
function others(idle) {
  let due = 1e9;
  for (const [path, a] of aside) {
    const now = performance.now(), on = works(a);
    if (a.on && !on) { if (a.hears) post({ event: 'mic 0' }); if (a.moves) post({ event: 'sense 0' }); }
    a.on = on;
    if (!on) continue;
    if (now >= a.due && (idle >= 1 || now - a.last > 25)) {
      let d = -1;
      try { d = within(path, () => ex.step(8)); } catch (e) { post({ log: path + ' has ended behind another app: ' + (e.stack || e), prio: 6 }); }
      if (d < 0) { drop(path); continue; }
      a.last = performance.now(); a.due = a.last + d;
      busy += a.last - now;
    }
    due = Math.min(due, Math.max(0, a.due - performance.now()));
  }
  return due;
}
const ring = w => () => { if (w !== who) for (const a of aside.values()) if (a.who === w) a.due = 0; if (running) soon(); };
let told = '';
const tellAside = () => { const l = [...aside].map(([path, a]) => ({ path, works: works(a) })), s = JSON.stringify(l); if (s !== told) { told = s; post({ aside: l }); } };
// A file that one app lets go may still be read by another one that knows it from before, a piece at a time: it stays until all of those are gone.
const doomed = [];
let alive = new Set();
const free_ = id => { if (src[id]) limbo.push(...src[id].ext); delete src[id]; };
function letGo(id) { const of = new Set(alive); of.delete(who); if (of.size) doomed.push({ id, of }); else free_(id); }
function over(a) { for (const k of a.notes) post({ unnote: k }); alive.delete(a.who); for (let i = doomed.length; i--;) { const d = doomed[i]; d.of.delete(a.who); if (!d.of.size) { doomed.splice(i, 1); free_(d.id); } } }
const seen = () => { back = false; post({ event: 'drawn', at: performance.now() }); };
function putAway() {
  const path = now_.split(' ')[0];
  if (!running || !path || !keep) return stop();
  settle(); save();
  const a = { ...hold(), last: 0, due: 0 }; a.on = works(a);
  if (!a.on) { if (hears) post({ event: 'mic 0' }); if (moves) post({ event: 'sense 0' }); }
  if (eye) post({ event: 'cam 0' });
  aside.set(path, a);
  // the one that was away longest goes first, but not one that has something to do
  while (aside.size > MOST || [...aside.values()].reduce((n, a) => n + a.mem.buffer.byteLength, 0) > ROOM && aside.size > 1) drop(([...aside].find(x => !works(x[1])) ?? [...aside][0])[0]);
  gpu = net = web = film = eye = null; hears = moves = false; notes = new Set(); who = {}; stop();
}
function drop(path) { const a = aside.get(path); aside.delete(path); if (a) { a.gpu?.end(); a.net?.end(); a.web?.end(); a.film?.end(1); if (a.on && a.hears) post({ event: 'mic 0' }); over(a); } }
function goOn(path, how) {
  const a = aside.get(path); aside.delete(path);
  post({ starting: path });
  const t = performance.now();
  enter(a); turned = size; back = true;
  if (hears) post({ event: 'mic 1' });
  if (eye) post({ event: 'cam 1 ' + eye.front });
  if (moves) post({ event: 'sense 1' });
  refresh();
  ex.pad(...put(pad ? 'on ' + pad : 'off')); ex.place(...put(spot)); if (heard) ex.sound(); if (cfg.blue) ex.blue(...put('{"ev":"lost"}'));
  ex.again(...put(how));
  if (wanted && notes.has(wanted)) ex.note(...put(wanted));
  wanted = '';
  running = true; saved = performance.now();
  post({ booted: 0, ms: performance.now() - t, at: t, path });
  tellAside(); loop();
}
function stop() { over(hold()); who = {}; notes = new Set(); stays = false; loud = -1e9; clearTimeout(leaving); back = false; keep = true; if (hears) { hears = false; post({ event: 'mic 0' }); } look([0]); if (moves) { moves = false; post({ event: 'sense 0' }); } gpu?.end(); net?.end(); web?.end(); film?.end(1); gpu = net = web = film = null; running = false; clearTimeout(timer); ex = null; mem = null; next = null; }
setInterval(() => {
  if (!running) return;
  const s = new Float64Array(mem.buffer, ex.stats(), 8);
  post({ stats: { used: s[0], linear: s[1], mapped: s[2], read: s[3], heap: s[4], classes: s[5], insns: s[6], threads: s[7], fps: frames, busy, disk: !!disk, stored: (extents - free.length - limbo.length) * EXT } });
  frames = 0; busy = 0;
  ex.apps(); tellAside(); if (owed) toDisk();
}, 1000);
async function fetchPack(i, tell) {
  const s = src[i]; if (s) return s;
  const p = cfg.packs[i], r = await fetch(p.url), rd = r.body.getReader(), parts = []; let got = 0;
  if (!r.ok) throw new Error(p.url + ' ' + r.status);
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (tell) post({ load: got, of: p.size, what: i }); }
  const b = new Blob(parts);
  return src[i] ||= { size: b.size, blob: b };
}
// languages, time zone and clock of the browser
function here() { const o = Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions(); return [navigator.languages.join(','), o.locale, o.timeZone, /h2[34]/.test(o.hourCycle) ? 24 : 12].join(' '); }
// `kept`: whatever is in front was put away in order and may stay, and the next one may be there still
async function start(what, kept) {
  const path = what.split(' ')[0], k = cfg.apps[path], on = kept && keep && aside.has(path);
  if (kept) putAway(); else { stop(); drop(path); }
  now_ = what;
  if (on) return goOn(path, what.slice(path.length + 1));
  post({ starting: path });
  if (k && !src[k]) await fetchPack(k, true);
  // the start reads hundreds of small pieces: do that from memory, then let go of it
  const s0 = src[0];
  s0.buf ||= new Uint8Array(await s0.blob.arrayBuffer());
  const i = await WebAssembly.instantiate(module, { env });
  if (now_ !== what) return;
  ex = i.exports; mem = ex.memory; alive.add(who); knows = edition;
  if (cfg.relay) net = openNet({ url: cfg.relay, bytes, ring: ring(who) });
  // pages go out like the apps do, so without a network there are none
  if (cfg.relay) web = openWeb({ url: new URL('../browser', location.href).href, bytes, ring: ring(who) });
  const t = performance.now();
  turned = size = [W, H];
  const r = ex.boot(W, H, cfg.dpi, cfg.level || 5, ...put(what), ...put([here(), ...[...apks].map(a => a[0] + ' ' + a[1])].join('\n')));
  post({ booted: r, ms: performance.now() - t, at: t, path });
  if (r) { stop(); return; }
  if (cfg.trace) ex.trace(cfg.trace);
  if (heard) ex.sound();
  if (spot) ex.place(...put(spot));
  if (pad) ex.pad(...put('on ' + pad));
  running = true; saved = performance.now(); loop();
  setTimeout(() => { s0.buf = null; }, 4000);
}
const on = {
  async init(m) {
    cfg = m; const c = m.canvas; W = c.width; H = c.height;
    ctx = c.getContext('2d', { alpha: false });
    if (!navigator.locks) { post({ event: 'dead This page has to be opened over https, or from localhost on this computer.' }); return; }
    await only();
    if (!m.forget) { await openDisk(); await loadApks(); }
    const code = WebAssembly.compileStreaming(fetch(m.wasm)).catch(async () => WebAssembly.compile(await (await fetch(m.wasm)).arrayBuffer()));
    await fetchPack(0, true);
    module = await code;
    post({ ready: 1, disk: !!disk, apks: [...apks.keys()] });
    await start(m.open || '');
    fetchPack(1);
  },
  open(m) {
    const [path] = m.what.split(' ');
    // an app is asked to put itself away; one that does not answer any more is ended
    if (running && now_ && !now_.startsWith(path + ' ') && now_ !== path) { ex.away(...put(m.what ? 'open ' + m.what : 'home')); soon(); clearTimeout(leaving); leaving = setTimeout(() => { save(); start(m.what); }, 2500); return; }
    if (running) save();
    return start(m.what, running && !now_);
  },
  async add(m) {
    if ((m.files ?? [m.file]).some(f => /\.(apk|xapk|apks|apkm)$/i.test(f.name))) [...aside.keys()].forEach(drop);
    if (running) save();
    // several at once: the device starts anew only once
    const all = m.files ?? [m.file], app = f => /\.apk$/i.test(f.name) || BUNDLE.test(f.name), files = all.filter(app), paths = files.map(f => guest(f.name));
    // anything else goes to the downloads of the device, and the app in front stays there
    for (const f of all.filter(f => !app(f))) { const id = napk++; src[id] = { size: f.size, blob: f }; if (!running || ex.bring(...put(f.name), id)) post({ unkept: f.name }); delete src[id]; }
    if (!files.length) { if (running) soon(); return; }
    files.forEach((f, i) => { const old = apks.get(paths[i]); if (old) delete src[old]; apks.set(paths[i], napk); src[napk++] = { size: f.size, blob: f }; post({ added: paths[i] }); });
    known = '';
    await start('');
    files.forEach((f, i) => { if (!BUNDLE.test(paths[i])) keepApk(paths[i], f); });
  },
  async remove(m) {
    [...aside.keys()].forEach(drop);
    if (running) save();
    const d = await root?.getDirectoryHandle('apk').catch(() => null);
    for (const p of m.paths) { delete src[apks.get(p)]; apks.delete(p); await d?.removeEntry(p.slice(10)).catch(() => { }); post({ event: 'removed ' + p }); }
    await start('');
  },
  async wipe() { [...aside.keys()].forEach(drop); stop(); owed = false; for (const h of [disk, ...metas]) h?.close(); for (const n of ['tinydroid.disk', 'tinydroid.meta0', 'tinydroid.meta1', 'apk']) await root?.removeEntry(n, { recursive: true }).catch(() => { }); post({ wiped: 1 }); },
  touch(m) { if (!running) return; tell(m); soon(); },
  wheel(m) { if (running) { ex.wheel(m.x, m.y, m.dx, m.dy, m.notch); soon(); } },
  key(m) { if (running) { ex.key(m.a, m.code, m.meta || 0); soon(); } },
  text(m) { if (running) { ex.text(...put(m.s)); soon(); } },
  compose(m) { if (running) { ex.compose(...put(m.s)); soon(); } },
  // where the device is: latitude, longitude, metres that it may be off; null: nobody knows
  place(m) { spot = m.at ? m.at.join(' ') : ''; if (running) ex.place(...put(spot)); },
  // how the device is held and moves: ten numbers
  sense(m) { if (moves) { ex.sensed(...m.d); soon(); } },
  // a controller for games came, went, or somebody uses it; the next app gets to know it as well
  pad(m) { if (m.s.startsWith('on ')) pad = m.s.slice(3); else if (m.s === 'off') pad = ''; if (running) { ex.pad(...put(m.s)); soon(); } },
  blue(m) { if (running) { ex.blue(...put(m.s)); soon(); } },
  clip(m) { if (running) { ex.clip(...put(m.s)); soon(); } },
  note(m) {
    if (!running) return;
    if (notes.has(m.key)) { ex.note(...put(m.key)); soon(); return; }
    // that of an app that is away: it comes in front, and hears of it there
    for (const [path, a] of aside) if (a.notes.has(m.key)) { wanted = m.key; return on.open({ what: path }); }
  },
  // what the microphone hears: 48 kHz, one number for each moment; without `pcm` the page may not listen
  heard(m) { if (!running) return; if (!hears && !behind) { for (const [path, a] of aside) if (a.hears && a.on) return within(path, () => on.heard(m)); } const n = m.pcm ? m.pcm.length : 0; let p = 0; if (n) { p = ex.alloc(n * 2); bytes(p, n * 2).set(new Uint8Array(m.pcm.buffer, m.pcm.byteOffset, n * 2)); } ex.heard(p, n); soon(); },
  // what the camera sees: a picture, upright; without one the page may not look, or there is no camera
  seen(m) {
    if (!running || !eye) { m.bmp?.close(); return; }
    let p = 0, w = 0, h = 0;
    if (m.bmp) { const d = sensor(m.bmp); m.bmp.close(); ({ w, h } = eye); p = ex.alloc(d.length); bytes(p, d.length).set(d); }
    ex.seen(p, w, h); soon();
  },
  save() { if (running) save(); if (owed) toDisk(); },
  sound() { heard = true; if (running) ex.sound(); },
};
onmessage = e => Promise.resolve(on[e.data.t](e.data)).catch(x => post({ event: 'dead ' + (x.stack || x) }));
