/**
 * The way out for the apps: a page cannot open connections of its own, so each one is a WebSocket to here, and this opens the real one.
 * The first bytes say where to, as to an HTTP proxy: CONNECT host:port. After that bytes go through as they are.
 *
 * `make run` and `make dev` have it built in, for their own page alone. Beside a page that lies elsewhere it runs by itself:
 *   RELAY_ORIGINS=https://name.example node web/relay.ts
 */
import { lookup } from 'node:dns'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { BlockList, connect, isIP, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'

const FULL = 1 << 20
const HEAD = 8192

/** Addresses that belong to this computer and its network. Apps are strangers there. */
const near = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) near.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) near.addSubnet(net, bits, 'ipv6')
export function isNear(ip: string): boolean {
  const old = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (old) return isNear(old[1])
  const kind = isIP(ip)
  // an IPv4 address written as IPv6 in some other way
  return !kind || /^::ffff:/i.test(ip) || near.check(ip, kind === 6 ? 'ipv6' : 'ipv4')
}

export function target(head: string): { host: string; port: number } | null {
  const m = /^CONNECT ([^\s:]+|\[[0-9a-f:.]+\]):(\d{1,5}) HTTP\/1\.[01]\r\n/i.exec(head)
  const port = m ? +m[2] : 0
  return m && port > 0 && port < 65536 ? { host: m[1].replace(/^\[|\]$/g, ''), port } : null
}

/** A connection to there; none where apps may not go. The address is looked at after the name was looked up, and it is the one that is used. */
export function reach(host: string, port: number, local: boolean): Socket | null {
  if (!local && isIP(host) && isNear(host)) return null
  return connect({
    host, port, noDelay: true, timeout: 0,
    lookup: (name, options, done) => lookup(name, { ...options, all: true }, (e, found) => {
      const good = e ? [] : found.filter(a => local || !isNear(a.address))
      if (!good.length) done(e ?? Object.assign(new Error('not allowed'), { code: 'EACCES' }), '', 4)
      else if (options.all) done(null, good)
      else done(null, good[0].address, good[0].family)
    }),
  })
}

function carry(ws: WebSocket, local: boolean) {
  let head = Buffer.alloc(0)
  let out: Socket | null = null
  let open = false
  const refuse = (status: string) => { if (ws.readyState === ws.OPEN) ws.send(Buffer.from(`HTTP/1.1 ${status}\r\n\r\n`)); ws.close() }

  function dial(host: string, port: number, first: Buffer) {
    const s = reach(host, port, local)
    if (!s) return refuse('403 Forbidden')
    out = s
    const late = setTimeout(() => s.destroy(new Error('no answer')), 20_000)
    s.on('connect', () => { clearTimeout(late); open = true; ws.send(Buffer.from('HTTP/1.1 200 OK\r\n\r\n')) })
    // what comes before the connection is there waits in the socket, in its order
    if (first.length) s.write(first)
    s.on('data', d => { ws.send(d, () => { if (s.isPaused() && ws.bufferedAmount < FULL) s.resume() }); if (ws.bufferedAmount > FULL) s.pause() })
    s.on('drain', () => ws.resume())
    s.on('end', () => { if (ws.readyState === ws.OPEN) ws.send('end') })
    s.on('error', () => { clearTimeout(late); if (open) ws.terminate(); else refuse('502 Bad Gateway') })
    s.on('close', () => { clearTimeout(late); ws.close() })
  }

  ws.on('message', (data: Buffer, binary) => {
    if (!binary) return void out?.end()
    if (out) { if (!out.write(data)) ws.pause(); return }
    head = Buffer.concat([head, data])
    const end = head.indexOf('\r\n\r\n')
    if (end < 0) { if (head.length > HEAD) refuse('431 Too Large'); return }
    const to = target(head.toString('latin1', 0, end + 2))
    if (to) dial(to.host, to.port, head.subarray(end + 4)); else refuse('400 Bad Request')
  })
  ws.on('close', () => out?.destroy())
  ws.on('error', () => out?.destroy())
}

/**
 * Answer at .../relay of a server. Without `origins` only pages of this very server may use it: browsers let every page open WebSockets to anywhere,
 * so anybody's page could go out through here otherwise. RELAY_LAN=1 lets apps reach this computer and its network, too.
 */
export function relay(server: Pick<Server, 'on'>, origins: string[] = [], local = process.env.RELAY_LAN === '1') {
  const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 16 << 20 })
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, rest: Buffer) => {
    if (!/\/relay$/.test((req.url ?? '').split('?')[0])) return
    const from = req.headers.origin ?? ''
    const own = URL.canParse(from) && new URL(from).host === req.headers.host
    if (!own && !origins.includes(from)) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    sockets.handleUpgrade(req, socket, rest, ws => carry(ws, local))
  })
}

if (import.meta.main ?? process.argv[1]?.endsWith('relay.ts')) {
  const origins = (process.env.RELAY_ORIGINS ?? '').split(',').filter(Boolean)
  const server = createServer((_, res) => void res.writeHead(204).end())
  relay(server, origins)
  server.listen(+(process.env.PORT ?? 8081), process.env.HOST ?? '127.0.0.1', () => console.log(`relay on port ${process.env.PORT ?? 8081} for ${origins.join(', ') || 'nobody: set RELAY_ORIGINS'}`))
}
