/**
 * The engine for web pages of the apps: Chrome or Chromium of this computer without a window, one for each app that shows a page.
 * A page cannot start a program, so the runtime asks here: a WebSocket at .../browser is the pipe to the browser, and through it go
 * the DevTools messages that the runtime speaks, each with a zero byte at its end.
 *
 * Whoever speaks DevTools has a whole browser, and an app is a stranger. So only the page of this very server may ask, and only
 * when nobody but this computer can reach the server. The browser has a folder of its own for each app and never the one of
 * the user. How it starts is decided here: the page says only which app, language and scale. Only the messages that the
 * runtime needs go through, with no address but one in the web, and what the browser fetches goes out as the apps do (relay.ts).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Duplex, Readable, Writable } from 'node:stream'
import { WebSocketServer } from 'ws'
import { reach, target } from './relay.ts'

/** How many may run at once */
const MOST = 2
const BIG = 32 << 20
/** The number of what is said from here, far above those of the runtime */
const OURS = 2_000_000_000

const NAMES = ['google-chrome-stable', 'google-chrome', 'chrome', 'chromium', 'chromium-browser', 'microsoft-edge-stable', 'microsoft-edge', 'brave-browser']
const PLACES = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/opt/google/chrome/chrome', '/usr/lib/chromium/chromium']
/** The browser of this computer. PHONETAB_BROWSER names another one, and an empty one there means none. */
export function find(): string | null {
  const named = process.env.PHONETAB_BROWSER
  if (named !== undefined) return named || null
  const there = (p: string) => { try { accessSync(p, constants.X_OK); return true } catch { return false } }
  const path = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  return [...NAMES.flatMap(n => path.map(d => join(d, n))), ...PLACES].find(there) ?? null
}

/** As Tinydroid starts it (host/src/web.rs): small, and nothing of what keeps pages in their place is switched off. Always the pipe, never a port. */
const FLAGS = ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--in-process-gpu', '--disable-gpu', '--renderer-process-limit=1', '--enable-low-end-device-mode',
  '--disable-extensions', '--disable-default-apps', '--disable-component-extensions-with-background-pages', '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--disable-breakpad', '--disable-sync', '--disable-client-side-phishing-detection', '--metrics-recording-only', '--no-pings',
  '--disk-cache-size=1048576', '--media-cache-size=1048576', '--disable-gpu-shader-disk-cache', '--hide-scrollbars', '--overscroll-history-navigation=0', '--allow-pre-commit-input', '--password-store=basic', '--use-mock-keychain', '--disable-notifications',
  '--disable-features=BackForwardCache,OverscrollHistoryNavigation,SpareRendererForSitePerProcess,Translate,OptimizationHints,OptimizationGuideModelDownloading,MediaRouter,DialMediaRouteProvider,AutofillServerCommunication,InterestFeedContentSuggestions,CertificateTransparencyComponentUpdater,OptimizationTargetPrediction,GlobalMediaControls,AudioServiceOutOfProcess',
  // everything goes through the proxy below, also what would find another way
  '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']
const PREFS = '{"credentials_enable_service":false,"credentials_enable_autosignin":false,"profile":{"password_manager_enabled":false,"password_manager_leak_detection":false},"autofill":{"profile_enabled":false,"credit_card_enabled":false},"translate":{"enabled":false}}'

/** What tinydroid.WebPage and host/src/web.rs say, but for files of this computer that go to a page (DOM.setFileInputFiles) */
const MAY = new Set(Object.entries({
  Browser: 'getVersion close',
  Target: 'setDiscoverTargets getTargets createTarget attachToTarget detachFromTarget closeTarget',
  Emulation: 'setDefaultBackgroundColorOverride setDeviceMetricsOverride setEmitTouchEventsForMouse setScriptExecutionDisabled setScrollbarsHidden setTouchEmulationEnabled setUserAgentOverride',
  Fetch: 'enable continueRequest failRequest fulfillRequest',
  Input: 'dispatchKeyEvent dispatchMouseEvent dispatchTouchEvent imeSetComposition insertText',
  Network: 'clearBrowserCache clearBrowserCookies deleteCookies getAllCookies setCookies',
  Page: 'enable navigate navigateToHistoryEntry reload stopLoading getFrameTree getNavigationHistory resetNavigationHistory setDocumentContent addScriptToEvaluateOnNewDocument removeScriptToEvaluateOnNewDocument createIsolatedWorld handleJavaScriptDialog setInterceptFileChooserDialog setWebLifecycleState setFontFamilies setFontSizes startScreencast stopScreencast screencastFrameAck captureScreenshot printToPDF',
  Runtime: 'enable evaluate addBinding removeBinding',
  Storage: 'clearCookies clearDataForOrigin getCookies setCookies',
}).flatMap(([domain, names]) => names.split(' ').map(n => `${domain}.${n}`)))

/** Every address in it is one in the web, or the empty page: no file:, chrome:, devtools: and so on */
function web(x: unknown): boolean {
  if (!x || typeof x !== 'object') return true
  return Object.entries(x).every(([k, v]) => k !== 'url' ? web(v) : typeof v === 'string' && (v === 'about:blank' || URL.canParse(v) && ['http:', 'https:', 'data:'].includes(new URL(v).protocol)))
}
/** May the browser hear this message of the runtime? If not: what the runtime hears instead, or nothing if it is no message at all. */
export function refused(text: string): string | null | false {
  let m: { id?: unknown; method?: unknown; params?: unknown; sessionId?: unknown }
  try { m = JSON.parse(text) } catch { return null }
  if (!m || typeof m !== 'object' || !Number.isInteger(m.id) || m.id as number >= OURS) return null
  if (typeof m.method === 'string' && MAY.has(m.method) && web(m.params)) return false
  return JSON.stringify({ id: m.id, error: { code: -32000, message: 'not allowed here' }, ...(typeof m.sessionId === 'string' ? { sessionId: m.sessionId } : {}) })
}

/** Messages end with a zero byte: hands over each one that is complete, and returns how many bytes wait for their end. */
function split(each: (m: Buffer) => void) {
  let parts: Buffer[] = [], size = 0
  return (d: Buffer) => {
    for (let i = d.indexOf(0); i >= 0; i = d.indexOf(0)) { each(Buffer.concat([...parts, d.subarray(0, i)])); parts = []; size = 0; d = d.subarray(i + 1) }
    if (d.length) { parts.push(d); size += d.length }
    return size
  }
}

/** The way out for the browser, as a proxy that only it knows: the same places as for the apps. RELAY_LAN=1 lets pages reach this computer and its network, too. */
export function proxy(local: boolean): Server {
  const p = createServer((req, res) => {
    const u = URL.canParse(req.url ?? '') ? new URL(req.url ?? '') : null
    const s = u?.protocol === 'http:' ? reach(u.hostname.replace(/^\[|\]$/g, ''), +(u.port || 80), local) : null
    if (!u || !s) return void res.writeHead(403).end()
    const out = request({ createConnection: () => s, method: req.method, path: u.pathname + u.search, headers: req.headers }, r => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res) })
    out.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
    req.pipe(out)
  })
  p.on('connect', (req: IncomingMessage, from: Socket, head: Buffer) => {
    const to = target(`CONNECT ${req.url} HTTP/1.1\r\n`), s = to && reach(to.host, to.port, local)
    if (!s) return void from.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    s.on('connect', () => { from.write('HTTP/1.1 200 OK\r\n\r\n'); s.write(head); s.pipe(from).pipe(s) })
    s.on('error', () => from.destroy())
    from.on('error', () => s.destroy())
  })
  return p.listen(0, '127.0.0.1')
}

const loopback = (a = '') => /^(::ffff:)?127\.|^::1$/.test(a)

/**
 * Answer at .../browser of a server that only this computer can reach. Returns whether there is a browser to answer with.
 * `exe` and `home` are where the browser is and where it keeps its folders.
 */
export function browser(server: Pick<Server, 'on' | 'address'>, local = process.env.RELAY_LAN === '1', exe = find(), home = join(tmpdir(), 'phonetab-web')): () => boolean {
  const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 16 << 20 })
  const running = new Map<string, { child: ChildProcess; end: () => void; gone: Promise<void> }>()
  let out: Server | null = null
  const alone = () => { const at = server.address(); return !!at && typeof at === 'object' && loopback(at.address) }
  const able = () => !!exe && alone()

  server.on('upgrade', async (req: IncomingMessage, socket: Duplex, rest: Buffer) => {
    const url = new URL(req.url ?? '', 'http://x')
    if (!/\/browser$/.test(url.pathname)) return
    const no = (status: string) => void socket.end(`HTTP/1.1 ${status}\r\n\r\n`)
    const from = req.headers.origin ?? ''
    // the name of the server is this computer's too, so no page of another name that was led here gets in
    const own = URL.canParse(from) && new URL(from).host === req.headers.host && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(from).hostname)
    if (!own || !alone() || !loopback(req.socket.remoteAddress)) return no('403 Forbidden')
    const app = url.searchParams.get('app') ?? '', lang = url.searchParams.get('lang') ?? '', scale = +(url.searchParams.get('scale') ?? '')
    if (!exe || !/^[\w./-]{1,200}$/.test(app)) return no('400 Bad Request')
    // one for each folder: the one before it goes first
    const name = app.replace(/\W+/g, '_')
    for (let old = running.get(name); old; old = running.get(name)) { old.end(); await old.gone }
    if (running.size >= MOST) return no('503 Service Unavailable')

    const dir = join(home, name)
    mkdirSync(join(dir, 'Default'), { recursive: true, mode: 0o700 })
    // its own questions (keep this password?) would wait for ever in a window that nobody sees
    if (!existsSync(join(dir, 'Default/Preferences'))) writeFileSync(join(dir, 'Default/Preferences'), PREFS)
    out ??= proxy(local)
    if (!out.listening) await new Promise(done => out?.once('listening', done))
    const child = spawn(exe, [...FLAGS, `--proxy-server=http://127.0.0.1:${(out.address() as AddressInfo).port}`, `--user-data-dir=${dir}`,
      `--lang=${/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang) ? lang : 'en-US'}`, `--force-device-scale-factor=${scale >= 0.5 && scale <= 4 ? scale : 1}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
    const to = child.stdio[3] as Writable, back = child.stdio[4] as Readable
    let end = () => { child.kill('SIGKILL') }
    running.set(name, { child, end: () => end(), gone: new Promise(done => child.once('close', () => { running.delete(name); done() })) })
    child.on('error', () => { running.delete(name); socket.destroy() })
    to.on('error', () => {})
    // also when it never became a WebSocket
    socket.on('close', () => end())

    sockets.handleUpgrade(req, socket, rest, ws => {
      // it ends by itself when the pipe closes, and saves what pages have stored; if it does not, it is made to
      end = () => { ws.close(); to.end(); setTimeout(() => child.kill('SIGKILL'), 2000).unref() }
      const say = (m: string) => to.write(m + '\0')
      // what a page downloads would land in the folder of the user
      say(JSON.stringify({ id: OURS, method: 'Browser.setDownloadBehavior', params: { behavior: 'deny' } }))
      const hear = split(m => { const s = m.toString(), r = refused(s); if (r === false) say(s); else if (r && ws.readyState === ws.OPEN) ws.send(Buffer.from(r + '\0')) })
      ws.on('message', (d: Buffer) => { if (hear(d) > BIG) ws.close() })
      const tell = split(m => { if (ws.readyState === ws.OPEN && !m.subarray(0, 20).toString().startsWith(`{"id":${OURS},`)) ws.send(Buffer.concat([m, Buffer.alloc(1)])) })
      back.on('data', tell)
      ws.on('error', () => end())
      child.once('close', () => ws.close())
      if (child.exitCode !== null) ws.close()
    })
  })
  const stop = () => { for (const r of running.values()) r.child.kill('SIGKILL'); out?.close() }
  server.on('close', stop)
  process.on('exit', stop)
  return able
}
