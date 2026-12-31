// A stand-in for Tinydroid's device.js, for working on the page and for its tests when the real runtime is not there.
// It speaks the same messages and draws a few plain screens. It runs no Android and no app.
'use strict';
let cfg, ctx, W, H, app = '', taps = 0, typed = '', running = false, frames = 0, insns = 0, apks = [];
const post = m => postMessage(m);
const wait = ms => new Promise(r => setTimeout(r, ms));
const name = p => p.replace(/.*\//, '').replace(/\.apk$/, '');
const tiles = () => [...Object.keys(cfg.apps), ...apks];
const cell = i => { const s = W / 4; return { x: (i % 4) * s + s * .18, y: H * .16 + Math.floor(i / 4) * s * 1.25, s: s * .64 }; };

function draw() {
  frames++;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  if (!app) {
    ctx.fillStyle = '#e9edf5'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#1a2238'; ctx.font = `600 ${W * .05}px sans-serif`; ctx.fillText('Demo device', W / 2, H * .07);
    ctx.font = `${W * .03}px sans-serif`; ctx.fillStyle = '#5a6480'; ctx.fillText('No Android runs here. The page is shown with a stand-in.', W / 2, H * .105);
    tiles().forEach((p, i) => {
      const c = cell(i);
      ctx.fillStyle = `hsl(${(i * 67 + 220) % 360} 55% 48%)`; ctx.beginPath(); ctx.roundRect(c.x, c.y, c.s, c.s, c.s * .24); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `600 ${c.s * .42}px sans-serif`; ctx.fillText(name(p)[0].toUpperCase(), c.x + c.s / 2, c.y + c.s / 2);
      ctx.fillStyle = '#1a2238'; ctx.font = `${W * .03}px sans-serif`; ctx.fillText(name(p).slice(0, 11), c.x + c.s / 2, c.y + c.s * 1.2);
    });
  } else {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#2747ff'; ctx.fillRect(0, 0, W, H * .09);
    ctx.fillStyle = '#fff'; ctx.font = `600 ${W * .05}px sans-serif`; ctx.textAlign = 'left'; ctx.fillText(name(app), W * .06, H * .045);
    ctx.textAlign = 'center'; ctx.fillStyle = '#1a2238'; ctx.font = `600 ${W * .2}px sans-serif`; ctx.fillText(String(taps), W / 2, H * .4);
    ctx.font = `${W * .035}px sans-serif`; ctx.fillStyle = '#5a6480'; ctx.fillText('Tap to count. Type to write. Right click goes back.', W / 2, H * .5);
    ctx.strokeStyle = '#c9cfdd'; ctx.lineWidth = 2; ctx.strokeRect(W * .08, H * .58, W * .84, H * .07);
    ctx.fillStyle = '#1a2238'; ctx.textAlign = 'left'; ctx.fillText(typed.slice(-34) || 'Text field', W * .11, H * .615);
  }
}

async function start(what) {
  running = false; app = what.split(' ')[0]; taps = 0; typed = '';
  post({ starting: app });
  const pack = cfg.apps[app];
  if (pack) for (let i = 1; i <= 4; i++) { await wait(120); post({ load: cfg.packs[pack].size * i / 4, of: cfg.packs[pack].size, what: pack }); }
  await wait(app ? 500 : 250);
  post({ booted: 0, ms: app ? 480 : 240, at: performance.now(), path: app });
  running = true;
  post({ log: `ActivityManager: Start proc ${app ? name(app) : 'launcher'}`, prio: 4 });
  draw();
  post({ event: 'drawn', at: performance.now() });
}

const on = {
  async init(m) {
    cfg = m; W = m.canvas.width; H = m.canvas.height; ctx = m.canvas.getContext('2d', { alpha: false });
    const held = new Promise(go => { const t = setTimeout(() => post({ taken: 1 }), 500); navigator.locks.request('tinydroid', () => { clearTimeout(t); go(); return new Promise(() => { }); }); });
    await held;
    for (let i = 1; i <= 10; i++) { await wait(90); post({ load: cfg.packs[0].size * i / 10, of: cfg.packs[0].size, what: 0 }); }
    post({ ready: 1, disk: true, apks });
    await start(m.open || '');
  },
  open(m) { return start(m.what); },
  async add(m) {
    const app = f => /\.(apk|xapk|apks|apkm)$/i.test(f.name), all = m.files ?? [m.file];
    for (const f of all.filter(f => !app(f))) post({ event: 'kept ' + f.name });
    if (!all.some(app)) return;
    for (const f of all.filter(app)) { const p = '/data/app/' + f.name.replace(/[^\w.-]+/g, '_'); if (!apks.includes(p)) apks.push(p); post({ added: p }); }
    await start('');
  },
  async remove(m) { for (const p of m.paths) { apks.splice(apks.indexOf(p), 1); post({ event: 'removed ' + p }); } await start(''); },
  wipe() { apks = []; post({ wiped: 1 }); },
  touch(m) {
    if (!running || m.a !== 1) return;
    if (app) { if (m.y > H * .58 && m.y < H * .65) post({ event: 'typing 1' }); else taps++; }
    else { const i = tiles().findIndex((_, k) => { const c = cell(k); return m.x > c.x && m.x < c.x + c.s && m.y > c.y && m.y < c.y + c.s; }); if (i >= 0) return start(tiles()[i]); }
    draw();
  },
  wheel() { },
  key(m) {
    if (!running || m.a) return;
    post({ log: `InputReader: key ${m.code}`, prio: 3 });
    if (m.code === 67) typed = typed.slice(0, -1);
    else if ((m.code === 4 || m.code === 3) && app) return start('');
    draw();
  },
  text(m) { typed += m.s; draw(); },
  compose() { },
  clip() { },
  sense() { },
  pad() { },
  blue() { },
  note() { },
  place() { },
  heard() { },
  seen(m) { m.bmp?.close(); },
  save() { },
  sound() { },
};
setInterval(() => {
  if (!running) return;
  insns += 4e6 + Math.random() * 2e6;
  const used = (app ? 38 : 24) * 1048576 + Math.sin(Date.now() / 4000) * 2e6 + taps * 2e5;
  post({ stats: { used, linear: 64 * 1048576, mapped: used * 1.4, read: 0, heap: used * .3, classes: app ? 3120 : 1840, insns, threads: app ? 14 : 9, fps: frames, busy: 40 + Math.random() * 60 + frames * 8, disk: true, stored: 3 * 1048576 } });
  frames = 0;
  if (Math.random() < .3) post({ log: `Choreographer: frame took ${(4 + Math.random() * 9).toFixed(1)} ms`, prio: 2 });
  if (Math.random() < .04) post({ log: 'StrictMode: policy violation; ~duration=42 ms', prio: 5 });
}, 1000);
onmessage = e => Promise.resolve(on[e.data.t](e.data)).catch(x => post({ event: 'dead ' + (x.stack || x) }));
