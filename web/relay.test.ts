import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createServer as tcp, type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { isNear, relay, target } from './relay.ts'

test('addresses of this computer and its network are near', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '0.0.0.0', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fe80::1', 'fd00::1', 'nonsense']) assert.ok(isNear(a), a)
  for (const a of ['1.1.1.1', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.ok(!isNear(a), a)
})

test('the first line says where to', () => {
  assert.deepEqual(target('CONNECT example.org:443 HTTP/1.1\r\n'), { host: 'example.org', port: 443 })
  for (const l of ['GET / HTTP/1.1\r\n', 'CONNECT example.org HTTP/1.1\r\n', 'CONNECT a:99999 HTTP/1.1\r\n', 'CONNECT a b:1 HTTP/1.1\r\n']) assert.equal(target(l), null)
})

async function setup(local: boolean) {
  const echo = tcp({ allowHalfOpen: true }, s => { s.pipe(s) }).listen(0, '127.0.0.1')
  const page = createServer().listen(0, '127.0.0.1')
  relay(page, [], local)
  await Promise.all([echo, page].map(s => s.listening || new Promise(done => s.once('listening', done))))
  const at = `127.0.0.1:${(page.address() as AddressInfo).port}`
  const go = (origin = `http://${at}`) => new WebSocket(`ws://${at}/relay`, { origin })
  const ask = (host = '127.0.0.1') => `CONNECT ${host}:${(echo.address() as AddressInfo).port} HTTP/1.1\r\n\r\n`
  return { go, ask, end: () => { echo.close(); page.close(); page.closeAllConnections() } }
}
const all = (ws: WebSocket) => new Promise<string>(done => { let s = ''; ws.on('message', (d: Buffer, binary) => { if (binary) s += d }); ws.on('close', () => done(s)); ws.on('error', e => done(String(e))) })

test('bytes go there and come back, and an end is passed on', async () => {
  const { go, ask, end } = await setup(true)
  const ws = go(), said = all(ws)
  await new Promise(done => ws.once('open', done))
  ws.send(Buffer.from(ask() + 'hel')); ws.send(Buffer.from('lo'))
  await new Promise<void>(done => { let s = ''; ws.on('message', (d: Buffer) => { s += d; if (s.endsWith('hello')) done() }) })
  ws.send('end')
  assert.equal(await said, 'HTTP/1.1 200 OK\r\n\r\nhello')
  end()
})

test('neither other pages nor the own network', async () => {
  const { go, ask, end } = await setup(false)
  assert.match(await all(go('https://elsewhere.example')), /403/)
  for (const host of ['127.0.0.1', 'localhost']) {
    const ws = go(), said = all(ws)
    await new Promise(done => ws.once('open', done))
    ws.send(Buffer.from(ask(host)))
    assert.match(await said, /^HTTP\/1.1 (403|502)/)
  }
  end()
})
