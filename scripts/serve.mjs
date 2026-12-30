// serve.mjs [port] [folder]: static server for the bundle, reachable from this computer only.
// The page uses no SharedArrayBuffer, so it needs no COOP/COEP headers.
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.png': 'image/png', '.ico': 'image/x-icon',
  '.gz': 'application/gzip', '.pack': 'application/octet-stream',
};
const COMPRESS = new Set(['.html', '.js', '.json', '.txt', '.wasm']); // packs are deflated already
const ICONS = {
  'favicon.ico': '<link rel="icon" href="favicon.ico" sizes="any">',
  'favicon-32.png': '<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">',
  'icon-192.png': '<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">',
  'apple-touch-icon.png': '<link rel="apple-touch-icon" href="apple-touch-icon.png">',
};
const hash = b => createHash('sha256').update(b).digest('hex').slice(0, 16);

// Everything is read once at the start, so restart after a new fetch. Packs are streamed from the disk.
export function load(dir, brand = join(ROOT, 'assets/brand')) {
  const icons = Object.keys(ICONS).filter(f => existsSync(join(brand, f)));
  for (const f of icons) copyFileSync(join(brand, f), join(dir, f));
  const files = new Map();
  for (const name of readdirSync(dir)) {
    const path = join(dir, name), ext = extname(name);
    if (name.startsWith('.') || !statSync(path).isFile()) continue;
    let body = readFileSync(path);
    const file = { type: TYPES[ext] ?? 'application/octet-stream', size: body.length, etag: `"${hash(body)}"` };
    if (ext === '.pack') { files.set(name, { ...file, path }); continue; }
    if (name === 'index.html') body = Buffer.from(body.toString().replace(/<title>.*?<\/title>/, '<title>PhoneTab: Android apps in a browser tab</title>').replace('</head>', () => icons.map(f => ICONS[f]).join('\n') + '\n</head>'));
    files.set(name, { ...file, body });
  }
  // the packs are the bulk of the download: with their hash in the address the browser never has to ask for them again
  const packs = JSON.parse(files.get('packs.json').body);
  for (const p of packs.packs) p.file += `?v=${files.get(p.file).etag.slice(1, -1)}`;
  files.get('packs.json').body = Buffer.from(JSON.stringify(packs));
  for (const [name, f] of files) {
    if (!f.body) continue;
    f.etag = `"${hash(f.body)}"`;
    if (COMPRESS.has(extname(name))) {
      f.br = brotliCompressSync(f.body, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
      f.gzip = gzipSync(f.body);
    }
  }
  return files;
}

export const serve = files => createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost'), f = files.get(url.pathname.slice(1) || 'index.html');
  if (!f) return res.writeHead(404).end('Not found');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const immutable = url.searchParams.get('v') === f.etag.slice(1, -1);
  const head = { 'Content-Type': f.type, ETag: f.etag, 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  if (f.br) head.Vary = 'Accept-Encoding';
  if (req.headers['if-none-match'] === f.etag) return res.writeHead(304, head).end();
  const accept = req.headers['accept-encoding'] ?? '', enc = f.br && ['br', 'gzip'].find(e => accept.includes(e));
  if (enc) head['Content-Encoding'] = enc;
  const body = enc ? f[enc] : f.body;
  res.writeHead(200, { ...head, 'Content-Length': body?.length ?? f.size });
  if (req.method === 'HEAD') res.end();
  else if (body) res.end(body);
  else createReadStream(f.path).on('error', () => res.destroy()).pipe(res);
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = +(process.argv[2] ?? 8080), dir = process.argv[3] ?? join(ROOT, 'dist');
  if (!existsSync(join(dir, 'packs.json'))) { console.error(`No bundle in ${dir}. Run: make fetch`); process.exit(1); }
  serve(load(dir))
    .on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken. Try: make serve PORT=${port + 1}` : e.message); process.exit(1); })
    .listen(port, 'localhost', () => console.log(`PhoneTab is at http://localhost:${port} (Ctrl+C stops it)`));
}
