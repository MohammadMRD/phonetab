import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { browser, proxy, refused } from './browser.ts'

const say = (method: string, params: object = {}, more: object = {}) => JSON.stringify({ id: 7, method, params, ...more })

test('only what the runtime needs gets to the browser, and no address but one in the web', () => {
  for (const m of [say('Page.navigate', { url: 'https://example.org/' }), say('Page.navigate', { url: 'about:blank' }), say('Target.createTarget', { url: 'about:blank', newWindow: true }), say('Runtime.evaluate', { expression: '1' }, { sessionId: 'S' }), say('Network.setCookies', { cookies: [{ name: 'a', value: 'b', url: 'http://example.org' }] })]) assert.equal(refused(m), false, m)
  const no = [say('Page.navigate', { url: 'file:///etc/passwd' }), say('Page.navigate', { url: 'chrome://settings' }), say('Page.navigate', { url: 'view-source:file:///' }), say('Page.navigate', { url: 7 }), say('Target.createTarget', { url: 'devtools://devtools' }),
    say('Fetch.continueRequest', { requestId: '1', url: 'file:///etc/hosts' }), say('Network.setCookies', { cookies: [{ url: 'file:///' }] }), say('DOM.setFileInputFiles', { files: ['/etc/passwd'] }), say('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: '/' }),
    say('Page.setDownloadBehavior'), say('IO.read'), say('Target.exposeDevToolsProtocol'), say('Target.createBrowserContext'), say('Security.setIgnoreCertificateErrors', { ignore: true }), say('SystemInfo.getInfo'), JSON.stringify({ id: 7 })]
  for (const m of no) assert.match(String(refused(m)), /^\{"id":7,"error"/, m)
  assert.match(String(refused(say('IO.read', {}, { sessionId: 'S' }))), /"sessionId":"S"\}$/)
  // no message at all, or one that takes a number of ours
  for (const m of ['', 'null', '[]', '{"method":"Page.enable"}', '{"id":2000000000,"method":"Page.enable"}']) assert.equal(refused(m), null, m)
})

/** A program that says again what it hears, the way the browser is spoken to: descriptor 3 in, 4 out */
function parrot() {
  const file = join(mkdtempSync(join(tmpdir(), 'phonetab-test-')), 'parrot')
  writeFileSync(file, `#!${process.execPath}\nconst fs = require('node:fs'); fs.writeFileSync(__dirname + '/args', process.argv.slice(2).join('\\n')); fs.createReadStream('', { fd: 3 }).pipe(fs.createWriteStream('', { fd: 4 }))\n`)
  chmodSync(file, 0o755)
  return file
}
async function setup(host = '127.0.0.1', exe = parrot()) {
  const page = createServer().listen(0, host), home = mkdtempSync(join(tmpdir(), 'phonetab-test-'))
  const able = browser(page, false, exe || null, home)
  await new Promise(done => page.once('listening', done))
  const at = `127.0.0.1:${(page.address() as AddressInfo).port}`
  const go = (query = 'app=/data/data/a.b/app_webview/engine&lang=de-DE&scale=2', origin = `http://${at}`, name = at) => new WebSocket(`ws://${at}/browser?${query}`, { origin, headers: { host: name } })
  return { go, able, home, exe, end: () => { page.close(); page.closeAllConnections() } }
}
const over = (ws: WebSocket) => new Promise<string>(done => { let s = ''; ws.on('message', (d: Buffer) => { s += d }); ws.on('close', () => done(s)); ws.on('error', e => done(String(e))) })

test('messages go to the browser and come back, the refused ones are answered here, and the page chooses nothing but folder, language and scale', async () => {
  const { go, able, home, exe, end } = await setup()
  assert.ok(able())
  const ws = go('app=/data/data/a.b/app_webview/engine&lang=de-DE&scale=2&flag=--no-sandbox'), said = over(ws)
  await new Promise(done => ws.once('open', done))
  const good = say('Page.navigate', { url: 'https://example.org/' })
  ws.send(Buffer.from(good.slice(0, 9))); ws.send(Buffer.from(good.slice(9) + '\0' + say('Page.navigate', { url: 'file:///etc/passwd' }) + '\0'))
  await new Promise<void>(done => { let n = 0; ws.on('message', () => { if (++n === 2) done() }) })
  ws.close()
  const heard = (await said).split('\0')
  assert.deepEqual(heard.sort(), ['', good, '{"id":7,"error":{"code":-32000,"message":"not allowed here"}}'].sort())
  assert.deepEqual(readdirSync(home), ['_data_data_a_b_app_webview_engine'])
  const args = readFileSync(join(dirname(exe), 'args'), 'utf8').split('\n')
  assert.ok(args.includes('--remote-debugging-pipe') && args.includes('--lang=de-DE') && args.includes('--force-device-scale-factor=2') && args.includes(`--user-data-dir=${join(home, '_data_data_a_b_app_webview_engine')}`))
  assert.ok(!args.some(a => /no-sandbox|remote-debugging-port|remote-allow-origins/.test(a)), args.join(' '))
  end()
})

test('nobody but the page of this server, on this computer alone, and not more than two at once', async () => {
  const one = await setup()
  assert.match(await over(one.go(undefined, 'https://elsewhere.example')), /403/)
  // a page of another name that was led to this computer
  assert.match(await over(one.go(undefined, 'http://elsewhere.example:80', 'elsewhere.example:80')), /403/)
  for (const q of ['', 'app=../../x y', 'app=' + 'a'.repeat(300)]) assert.match(await over(one.go(q)), /400/, q)
  const first = one.go('app=a'), second = one.go('app=b')
  await Promise.all([first, second].map(ws => new Promise(done => ws.once('open', done))))
  assert.match(await over(one.go('app=c')), /503/)
  // the same app again: the one before it goes
  const gone = over(first), again = one.go('app=a')
  await new Promise(done => again.once('open', done))
  await gone
  for (const ws of [second, again]) { const o = over(ws); ws.close(); await o }
  one.end()

  const open = await setup('0.0.0.0')
  assert.ok(!open.able())
  assert.match(await over(open.go()), /403/)
  open.end()
  const none = await setup('127.0.0.1', '')
  assert.ok(!none.able())
  assert.match(await over(none.go()), /400/)
  none.end()
})

test('pages do not reach this computer or its network', async () => {
  const near = createServer((_, res) => void res.end('secret')).listen(0, '127.0.0.1'), p = proxy(false)
  await Promise.all([near, p].map(s => s.listening || new Promise(done => s.once('listening', done))))
  const port = (near.address() as AddressInfo).port, via = { host: '127.0.0.1', port: (p.address() as AddressInfo).port }
  const status = (o: object) => new Promise<number>(done => { const r = request({ ...via, ...o }, res => { res.resume(); done(res.statusCode ?? 0) }); r.on('connect', res => { res.socket.destroy(); done(res.statusCode ?? 0) }); r.on('error', () => done(0)); r.end() })
  for (const host of ['127.0.0.1', 'localhost', '[::1]', '0.0.0.0']) {
    assert.notEqual(await status({ path: `http://${host}:${port}/` }), 200, host)
    assert.notEqual(await status({ method: 'CONNECT', path: `${host}:${port}` }), 200, host)
  }
  // not a proxy for a page that only knows its address
  assert.equal(await status({ path: '/' }), 403)
  near.close(); p.close(); p.closeAllConnections()
})
