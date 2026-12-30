import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { load, serve } from './serve.mjs';

test('headers, compression, versioned packs, icons', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'serve-')), brand = mkdtempSync(join(tmpdir(), 'brand-'));
  const put = (d, f, s) => writeFileSync(join(d, f), s);
  put(dir, 'index.html', '<head><title>x</title></head>'); put(dir, 'tinydroid.wasm', 'w'.repeat(5000)); put(dir, 'system.pack', 'pack'); put(dir, '.run', '1');
  put(dir, 'packs.json', JSON.stringify({ packs: [{ file: 'system.pack', size: 4 }], apps: {} }));
  put(brand, 'favicon.ico', 'icon');
  const server = serve(load(dir, brand)); t.after(() => server.close());
  await new Promise(r => server.listen(0, 'localhost', r));
  const ask = (path, headers = {}) => new Promise((ok, no) => get({ port: server.address().port, host: 'localhost', path, headers, agent: false }, async r => {
    let body = ''; for await (const c of r) body += c; ok({ status: r.statusCode, h: r.headers, body });
  }).on('error', no));

  const wasm = await ask('/tinydroid.wasm', { 'accept-encoding': 'gzip, br' });
  assert.equal(wasm.h['content-type'], 'application/wasm'); assert.equal(wasm.h['content-encoding'], 'br'); assert.equal(wasm.h['cache-control'], 'no-cache');
  assert.equal((await ask('/tinydroid.wasm', { 'if-none-match': wasm.h.etag })).status, 304);
  assert.equal((await ask('/tinydroid.wasm')).body.length, 5000);

  const { file } = JSON.parse((await ask('/packs.json')).body).packs[0], pack = await ask('/' + file);
  assert.match(file, /^system\.pack\?v=/); assert.equal(pack.body, 'pack'); assert.match(pack.h['cache-control'], /immutable/);
  assert.equal((await ask('/system.pack?v=old')).h['cache-control'], 'no-cache');

  assert.match((await ask('/')).body, /<title>PhoneTab/);
  assert.match((await ask('/')).body, /favicon\.ico/); assert.doesNotMatch((await ask('/')).body, /apple-touch/);
  assert.equal((await ask('/favicon.ico')).body, 'icon');
  assert.ok(!readdirSync(dir).includes('favicon.ico'));
  for (const p of ['/.run', '/../serve.mjs', '/%2e%2e/serve.mjs', '/nothing']) assert.equal((await ask(p)).status, 404);
});
