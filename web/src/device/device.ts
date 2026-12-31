import { toast } from 'sonner'
import { appId, megabytesOfDownload } from '@/lib/format'
import { settings } from '@/lib/settings'
import { createStore } from '@/lib/store'
import { Blue, hasBluetooth, type Want } from './blue'
import { watch, type Watch } from './camera'
import { follow } from './motion'
import { followPad, rumble } from './pad'
import { KEY, keyCode, pair, textDiff, wheelDrag, type FromDevice, type PackList, type Stats, type ToDevice, isApp } from './protocol'

export type Phase = 'loading' | 'starting' | 'running' | 'taken' | 'stopped' | 'failed'

export interface DeviceState {
  phase: Phase
  /** the stand-in runtime is running, not Tinydroid */
  demo: boolean
  progress: { got: number; of: number; what: string } | null
  /** path of the app in front, '' for the home screen */
  app: string
  /** the app has drawn its first picture */
  drawn: boolean
  /** when the app in front was started, in the time of performance.now() */
  since: number
  size: [number, number]
  /** apps can reach the network; null until it is known */
  online: boolean | null
  /** whether the browser gave the device a disk; null until it is known */
  persistent: boolean | null
  bundled: { path: string; size: number }[]
  installed: string[]
  stats: Stats | null
  bootMs: number | null
  problem: string
  recording: boolean
  /** an app hears what the microphone hears */
  listening: boolean
  /** an app sees what the camera sees */
  watching: boolean
  /** an app wants to know how the device moves */
  sensing: boolean
  /** apps that were left and wait in memory; those that work go on there */
  aside: { path: string; works: boolean }[]
  /** an app looks for Bluetooth devices, and for which */
  seeking: Want[] | null
  /** crashes and stops in the log that nobody has looked at yet */
  unseen: number
}

export interface LogLine {
  id: number
  at: number
  prio: number
  text: string
}

export interface Options {
  width: number
  height: number
  dpi: number
  level: number
  graphics: boolean
  network: boolean
  relay: string
  forget?: boolean
  open?: string
}

const HISTORY = 120
/** The number of the second finger */
const FURTHER = 1000
const LOG_LIMIT = 4000

const blank = (): DeviceState => ({
  phase: 'loading', demo: false, progress: null, app: '', drawn: false, since: 0, size: [720, 1280], online: null, persistent: null,
  bundled: [], installed: [], stats: null, bootMs: null, problem: '', recording: false, listening: false, watching: false, sensing: false, aside: [], seeking: null, unseen: 0,
})

export const deviceState = createStore<DeviceState>(blank())
/** Counts up with every change of `logs` and `history`, which are changed in place. */
export const logTick = createStore(0)
export const statTick = createStore(0)
export const logs: LogLine[] = []
export const history = { memory: [] as number[], frames: [] as number[], busy: [] as number[], insns: [] as number[] }

let lineId = 0
function log(text: string, prio = 4) {
  logs.push({ id: ++lineId, at: Date.now(), prio, text })
  if (logs.length > LOG_LIMIT) logs.splice(0, LOG_LIMIT / 4)
  logTick.set(n => n + 1)
}
export function clearLogs() {
  logs.length = 0
  deviceState.patch({ unseen: 0 })
  logTick.set(n => n + 1)
}

/** Its two packages: where they are beside the runtime, and in the device */
export const MICROG = [{ file: 'gms.apk', path: '/data/app/microg-gms.apk' }, { file: 'store.apk', path: '/data/app/microg-store.apk' }]

const RUNTIME = new URL('runtime/', document.baseURI).href

/** The relay that apps go out through: the one that was named, or the one of the server that this page comes from, if it has one. */
async function findRelay({ network, relay }: Options): Promise<string | null> {
  if (!network) return null
  if (relay) return URL.canParse(relay) && /^wss?:$/.test(new URL(relay).protocol) ? relay : null
  const own = new URL('relay', document.baseURI)
  // a server without one answers with an error, or with this page
  const there = await fetch(own).then(r => r.status === 204, () => false)
  own.protocol = own.protocol === 'https:' ? 'wss:' : 'ws:'
  return there ? own.href : null
}

/** One run of the device: a canvas, the worker that draws on it, and everything that feeds it. */
export class Device {
  readonly canvas = document.createElement('canvas')
  private readonly field = document.createElement('input')
  private readonly worker = new Worker(RUNTIME + 'device.js')
  private readonly ending = new AbortController()
  private names: Record<string, number> = {}
  private ready = false
  private writing = false
  private composing = false
  /** ends listening to the microphone */
  private deafen: (() => void) | null = null
  private wants = false
  private asking: Promise<MediaStream> | null = null
  private eye: Watch | null = null
  private pinching: { x: number; y: number; apart: number } | null = null
  private lifting = 0
  private typed = ''
  private tapped = { x: 0, y: 0 }
  private lastInsns = 0
  private audio: AudioContext | null = null
  private gain: GainNode | null = null
  private heard = 0
  private volume = 1
  private readonly blue = new Blue(s => this.send({ t: 'blue', s }), seeking => deviceState.patch({ seeking }))
  private still: (() => void) | null = null
  private readonly notes = new Map<string, Notification>()
  private recorder: MediaRecorder | null = null

  private readonly options: Options

  constructor(glass: HTMLElement, options: Options) {
    this.options = options
    logs.length = 0
    for (const series of Object.values(history)) series.length = 0
    deviceState.set({ ...blank(), size: [options.width, options.height] })

    const { canvas, field } = this
    canvas.width = options.width
    canvas.height = options.height
    canvas.tabIndex = 0
    canvas.setAttribute('aria-label', 'Screen of the device')
    canvas.className = 'block size-full touch-none outline-none'
    // Input methods work on a word in this field, which nobody sees: it lies where the caret is, and their lists open there.
    Object.assign(field, { autocomplete: 'off', autocapitalize: 'off', spellcheck: false, tabIndex: -1 })
    field.setAttribute('aria-label', 'Type into the app')
    field.className = 'pointer-events-none fixed bottom-0 left-0 h-11 w-60 border-0 p-0 text-base opacity-0'
    glass.append(canvas, field)

    this.worker.onmessage = e => this.hear(e.data)
    this.worker.onerror = e => this.fail('This browser cannot run the device.', e.message)
    this.listen()
    this.boot(canvas.transferControlToOffscreen()).catch(e => this.fail('The files of the system could not be loaded.', String(e)))
  }

  private async boot(screen: OffscreenCanvas) {
    const [answer, relay] = await Promise.all([fetch(RUNTIME + 'packs.json'), findRelay(this.options)])
    if (!answer.ok) throw new Error(`runtime/packs.json: ${answer.status}`)
    const list: PackList = await answer.json()
    const { options } = this
    this.names = list.apps
    if (this.ending.signal.aborted) return
    deviceState.patch({
      online: !!relay,
      demo: !!list.demo,
      bundled: Object.entries(list.apps).map(([path, pack]) => ({ path, size: list.packs[pack]?.size ?? 0 })),
    })
    const open = options.open && Object.keys(list.apps).find(p => appId(p) === options.open)
    this.send(
      {
        t: 'init', canvas: screen, dpi: options.dpi, wasm: RUNTIME + 'tinydroid.wasm',
        packs: list.packs.map(p => ({ url: RUNTIME + p.file, size: p.size })),
        apps: list.apps, forget: !!options.forget, level: options.level, trace: 0, gl: options.graphics, quick: !new URLSearchParams(location.search).has('interpret'), relay, mic: !!navigator.mediaDevices?.getUserMedia, cam: !!navigator.mediaDevices?.getUserMedia, blue: hasBluetooth(), ...(open ? { open } : {}),
      },
      [screen],
    )
  }

  dispose() {
    this.stopRecording()
    void this.listenFor(false)
    this.watchFor(false)
    this.moveFor(false)
    this.blue.end()
    this.ending.abort()
    this.worker.terminate()
    void this.audio?.close()
    this.forgetNotes()
    this.canvas.remove()
    this.field.remove()
  }

  private send(message: ToDevice, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer)
  }

  private fail(problem: string, detail = '') {
    if (detail) log(detail, 6)
    deviceState.patch({ phase: 'failed', problem: detail ? `${problem} ${detail}` : problem, progress: null })
  }

  // ---- what the device says ----

  private hear(d: FromDevice) {
    if (d.pcm) return this.play(d.pcm)
    if (d.look) return this.eye?.next()
    if (d.log !== undefined) return log(d.log, d.prio)
    if (d.stats) return this.count(d.stats)
    if (d.load !== undefined) {
      const path = d.what ? Object.keys(this.names).find(p => this.names[p] === d.what) : undefined
      deviceState.patch({ progress: { got: d.load, of: d.of ?? d.load, what: d.what ? (path ? appId(path) : 'the app') : 'the system' } })
    } else if (d.starting !== undefined) {
      this.setWriting(false)
      this.blue.end()
      deviceState.set(s => ({ ...s, seeking: null, phase: 'starting', app: d.starting!, drawn: false, since: performance.now(), progress: null, problem: '' }))
    } else if (d.taken) deviceState.patch({ phase: 'taken', progress: null })
    else if (d.booted !== undefined) {
      if (d.booted) this.fail('The device does not start.', `code ${d.booted}`)
      else deviceState.patch({ phase: 'running', bootMs: d.ms ?? null })
    } else if (d.ready) {
      this.ready = true
      deviceState.patch({ persistent: !!d.disk, installed: d.apks ?? [] })
    } else if (d.turned) deviceState.patch({ size: d.turned })
    else if (d.added) {
      log(`installing ${d.added}`)
      deviceState.set(s => ({ ...s, installed: s.installed.includes(d.added!) ? s.installed : [...s.installed, d.added!] }))
    } else if (d.installed) deviceState.patch({ installed: d.installed })
    else if (d.blue) void this.blue.order(d.blue)
    else if (d.clip !== undefined) this.copied(d.clip)
    else if (d.note) this.notify(d.note, d.behind)
    else if (d.aside) deviceState.patch({ aside: d.aside })
    else if (d.unnote !== undefined) this.notes.get(d.unnote)?.close()
    else if (d.file !== undefined && d.blob) download(d.blob, d.file)
    else if (d.unkept !== undefined) toast.error('The file could not be put into the device', { description: d.unkept })
    else if (d.wiped) location.reload()
    else if (d.event) this.event(d.event)
  }

  private event(e: string) {
    const [kind, ...rest] = e.split(' ')
    const value = rest.join(' ')
    const broke = kind === 'crash' || kind === 'dead'
    log(e.slice(0, 1500), broke ? 6 : 4)
    // Apps write harmless lines as errors, so only what the device itself reports counts as news.
    if (broke) deviceState.set(s => ({ ...s, unseen: s.unseen + 1 }))
    const { field, canvas } = this
    if (kind === 'typing') {
      this.setWriting(value === '1')
      if (document.activeElement === field || document.activeElement === canvas) {
        field.blur()
        ;(this.writing ? field : canvas).focus({ preventScroll: true })
      }
    } else if (kind === 'caret') this.place(value.split(' ').map(Number) as [number, number, number, number])
    else if (kind === 'drawn') deviceState.patch({ drawn: true })
    else if (kind === 'keyboard') {
      if (value === '1') this.showKeyboard()
      else if (!this.writing && document.activeElement === field) canvas.focus({ preventScroll: true })
    } else if (kind === 'pick') document.dispatchEvent(new Event('phonetab:pick'))
    else if (kind === 'removed') deviceState.set(s => ({ ...s, installed: s.installed.filter(p => p !== value) }))
    else if (kind === 'kept') toast.success('The file is in the downloads of the device', { description: value })
    else if (kind === 'sense') this.moveFor(value === '1')
    else if (kind === 'shake') this.vibrate(value.split(' ').map(Number))
    else if (kind === 'mic') void this.listenFor(value === '1')
    else if (kind === 'cam') this.watchFor(rest[0] === '1', rest[1] === '1')
    else if (kind === 'place') {
      settings.patch({ panel: 'settings' })
      toast('The app wants to know where the device is', { description: settings.get().place === 'off' ? 'Choose what apps are told under Location, then go back to the app.' : 'A location is set. Allow the app to know it, if it asks.' })
    } else if (kind === 'url') {
      if (/^https?:/.test(value)) toast('The app wants to open a page', { description: value.slice(0, 90), action: { label: 'Open', onClick: () => window.open(value, '_blank', 'noopener') } })
    } else if (kind === 'crash') toast.error('The app has stopped', { description: value.split('\n')[0].slice(0, 160) })
    else if (kind === 'full') toast.warning('The storage of the browser is full', { description: 'The latest data was not saved.' })
    else if (kind === 'dead') {
      deviceState.patch({ phase: 'stopped', problem: value.slice(0, 200) })
      setTimeout(() => this.ready && !this.ending.signal.aborted && this.send({ t: 'open', what: '' }), 3500)
    }
  }

  /** An app wants to know how the device moves, or none does any more. */
  private moveFor(on: boolean) {
    this.still?.()
    this.still = on ? follow(d => this.send({ t: 'sense', d })) : null
    deviceState.patch({ sensing: on })
  }

  async chooseBluetooth() {
    try {
      await this.blue.choose(deviceState.get().seeking ?? [])
      deviceState.patch({ seeking: null })
    } catch (e) {
      // closing the browser's list is an answer as well
      if (!(e instanceof DOMException) || e.name !== 'NotFoundError') toast.error('Bluetooth does not work here', { description: String(e instanceof Error ? e.message : e) })
    }
    this.focus()
  }

  chooseNoBluetooth() {
    this.blue.refuse()
    deviceState.patch({ seeking: null })
    this.focus()
  }

  /** A phone shakes, or a controller. On a computer without one it is to be seen. */
  private vibrate(ms: number[]) {
    if (navigator.vibrate?.(ms) && matchMedia('(pointer: coarse)').matches) return
    const all = ms.reduce((a, b) => a + b, 0)
    if (rumble(ms) || !all || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    this.canvas.animate([0, -3, 3, -2, 2, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 80, iterations: Math.min(12, Math.ceil(all / 80)) })
  }

  /** An app has copied a text. Some browsers let a page do the same only right after a click. */
  private copied(text: string) {
    const write = () => navigator.clipboard.writeText(text)
    Promise.resolve().then(write).catch(() => toast('An app has copied a text', { action: { label: 'Copy here too', onClick: () => void write().catch(() => toast.error('The browser does not let this page copy')) } }))
  }

  /** Shown outside of the page while nobody looks at it. In the page there is the status bar of the device. */
  private notify([key, title, body]: [string, string, string], behind = '') {
    if (!settings.get().notify) return
    if (behind && document.hasFocus()) { toast(title || 'PhoneTab', { id: key, description: body, action: { label: 'Open', onClick: () => this.send({ t: 'note', key }) } }); return }
    if (document.hasFocus() || !('Notification' in window) || Notification.permission !== 'granted') return
    // (browsers on phones have no such constructor)
    try {
      const note = new Notification(title || 'PhoneTab', { body, tag: key, icon: new URL('brand/icon-192.png', document.baseURI).href })
      note.onclick = () => { window.focus(); this.send({ t: 'note', key }); note.close() }
      note.onclose = () => { if (this.notes.get(key) === note) this.notes.delete(key) }
      this.notes.set(key, note)
    } catch { /* there are none here */ }
  }

  private forgetNotes() {
    for (const note of this.notes.values()) note.close()
    this.notes.clear()
  }

  private count(stats: Stats) {
    const push = (series: number[], v: number) => {
      series.push(v)
      if (series.length > HISTORY) series.shift()
    }
    push(history.memory, stats.used / 1048576)
    push(history.frames, stats.fps)
    push(history.busy, Math.min(100, stats.busy / 10))
    push(history.insns, this.lastInsns && stats.insns >= this.lastInsns ? stats.insns - this.lastInsns : 0)
    this.lastInsns = stats.insns
    deviceState.patch({ stats })
    statTick.set(n => n + 1)
  }

  // ---- what the visitor does ----

  open(path: string) {
    this.send({ t: 'open', what: path })
  }

  /** Installs apps, and puts all other files into the downloads of the device. */
  take(files: Iterable<File> | null | undefined) {
    const list = [...(files ?? [])]
    if (!list.length) return
    if (list.some(f => isApp(f.name))) deviceState.patch({ phase: 'starting', app: '', drawn: false, since: performance.now() })
    for (const f of list) log(`reading ${f.name}`)
    this.send({ t: 'add', files: list })
  }

  /** Install microG, which stands in for Google's services, or remove it. Apps find it from their next start on. */
  async microg(on: boolean) {
    if (!on) return this.send({ t: 'remove', paths: MICROG.map(m => m.path) })
    const files = await Promise.all(MICROG.map(async ({ file, path }) => {
      const answer = await fetch(`${RUNTIME}microg/${file}`, { signal: this.ending.signal }), blob = await answer.blob()
      // a server without it answers with an error, or with this page
      if (!answer.ok || await blob.slice(0, 2).text() !== 'PK') throw new Error('missing')
      return new File([blob], path.slice(path.lastIndexOf('/') + 1))
    }))
    this.send({ t: 'add', files })
  }

  /** Tell apps that may know it where the device is. */
  locate(at: [number, number, number] | null) {
    this.send({ t: 'place', at })
  }

  wipe() {
    this.send({ t: 'wipe' })
  }

  save() {
    if (this.ready) this.send({ t: 'save' })
  }

  press(code: number, meta = 0) {
    this.send({ t: 'key', a: 0, code, meta })
    this.send({ t: 'key', a: 1, code, meta })
  }

  type(text: string) {
    if (text) this.send({ t: 'text', s: text })
  }

  showKeyboard() {
    this.field.value = this.typed = ''
    this.field.focus({ preventScroll: true })
  }

  focus() {
    this.canvas.focus({ preventScroll: true })
  }

  private setWriting(on: boolean) {
    this.writing = on
    this.composing = false
    this.field.value = this.typed = ''
  }

  /** Where a finger is, and when it was there */
  private finger(e: PointerEvent) {
    return { ...this.point(e), at: performance.timeOrigin + e.timeStamp }
  }

  private point(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect()
    const [w, h] = deviceState.get().size
    return { x: ((e.clientX - r.left) / r.width) * w, y: ((e.clientY - r.top) / r.height) * h }
  }

  /** The wheel with Ctrl or Cmd, which is also what browsers make of two fingers on a touchpad: two fingers on the glass that go apart or together. */
  private pinch(e: WheelEvent) {
    const [width] = deviceState.get().size
    // Android takes two fingers for a pinch only when they are 27 mm apart, about half of the screen: they begin where there is room for their way
    const at = this.pinching ?? { ...this.point(e), apart: width * (e.deltaY > 0 ? 0.44 : 0.25) }
    const say = (a: 0 | 1 | 2) => pair(at.x, at.y, at.apart, width).forEach((p, k) => this.send({ t: 'touch', a, who: FURTHER + k, ...p }))
    clearTimeout(this.lifting)
    if (!this.pinching) { this.pinching = at; say(0) }
    at.apart *= Math.exp(-Math.max(-25, Math.min(25, e.deltaY * (e.deltaMode ? 33 : 1))) / 100)
    say(2)
    const lift = () => { this.pinching = null; say(1) }
    // no room to go on: the next turn begins anew
    if (at.apart > width * 0.5 || at.apart < width * 0.24) lift(); else this.lifting = window.setTimeout(lift, 160)
  }

  private place([left, top, , bottom]: [number, number, number, number]) {
    const [w, h] = deviceState.get().size
    // a view that is no field for text, such as a web page: write where the finger was
    if (bottom - top > h / 7) [left, top, bottom] = [this.tapped.x, this.tapped.y - 20, this.tapped.y + 20]
    const r = this.canvas.getBoundingClientRect()
    Object.assign(this.field.style, {
      left: `${r.left + (left / w) * r.width}px`,
      top: `${r.top + (top / h) * r.height}px`,
      bottom: 'auto',
      height: `${Math.max(8, ((bottom - top) / h) * r.height)}px`,
    })
  }

  private listen() {
    const { canvas, field } = this
    const on = { signal: this.ending.signal }
    let down = false
    // fingers after the first one, on a screen that can be touched: their numbers begin far above those that the device gives to keys
    const more = new Map<number, number>()

    on.signal.addEventListener('abort', followPad(s => this.send({ t: 'pad', s })))
    canvas.addEventListener('mousedown', e => { if (this.writing) e.preventDefault() }, on)
    canvas.addEventListener('pointerdown', e => {
      if (!e.isPrimary && e.pointerType === 'touch') {
        let who = FURTHER
        while ([...more.values()].includes(who)) who++
        more.set(e.pointerId, who)
        canvas.setPointerCapture(e.pointerId)
        return this.send({ t: 'touch', a: 0, who, ...this.finger(e) })
      }
      if (!e.isPrimary || e.button) return
      if (this.composing) { field.blur(); field.focus({ preventScroll: true }) }
      this.wake()
      down = true
      this.tapped = this.point(e)
      canvas.setPointerCapture(e.pointerId)
      this.send({ t: 'touch', a: 0, ...this.finger(e) })
    }, on)
    canvas.addEventListener('pointermove', e => { if (down && e.isPrimary) this.send({ t: 'touch', a: 2, ...this.finger(e) }) }, on)
    canvas.addEventListener('pointerup', e => { if (down && e.isPrimary) { down = false; this.send({ t: 'touch', a: 1, ...this.finger(e) }) } }, on)
    canvas.addEventListener('pointercancel', e => { if (down) { down = false; this.send({ t: 'touch', a: 3, ...this.finger(e) }) } }, on)
    for (const [name, a] of [['pointermove', 2], ['pointerup', 1], ['pointercancel', 3]] as const) canvas.addEventListener(name, e => {
      const who = more.get(e.pointerId)
      if (!who) return
      if (a !== 2) more.delete(e.pointerId)
      this.send({ t: 'touch', a, who, ...this.finger(e) })
    }, on)
    canvas.addEventListener('contextmenu', e => { e.preventDefault(); this.press(KEY.back) }, on)
    canvas.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey || e.metaKey) this.pinch(e); else this.send({ t: 'wheel', ...this.point(e), ...wheelDrag(e) }) }, { ...on, passive: false })

    // A key is down for as long as somebody holds it, and comes up as what it went down as.
    const held = new Map<string, number>()
    const which = (e: KeyboardEvent) => e.code || e.key
    const rest = () => { for (const code of held.values()) this.send({ t: 'key', a: 1, code, meta: 0 }); held.clear() }
    // copy, cut, select all and undo, as Android knows them
    const EDIT: Record<string, number> = { a: 29, c: 31, x: 52, z: 54 }
    const keydown = (e: KeyboardEvent) => {
      const edit = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && EDIT[e.key.toLowerCase()]
      if (edit) { e.preventDefault(); this.press(edit, 0x3000); return }
      if (e.key === 'F9' && e.ctrlKey && e.shiftKey) { e.preventDefault(); if (!e.repeat) this.gameKeys(); return }
      if (e.metaKey || e.altKey || e.isComposing || (e.ctrlKey && e.code !== 'ControlLeft')) return
      const code = held.get(which(e)) ?? keyCode(e, this.writing || e.target === field)
      if (code) {
        // an input method has taken the key
        if (e.target === field && (e.key === 'Backspace' || e.key === 'Enter') && e.keyCode === 229) return
        e.preventDefault()
        held.set(which(e), code)
        this.send({ t: 'key', a: 0, code, meta: +e.shiftKey })
        field.value = this.typed = ''
      } else if (e.key.length === 1 && e.target !== field) {
        e.preventDefault()
        this.type(e.key)
      }
    }
    const keyup = (e: KeyboardEvent) => {
      const code = held.get(which(e))
      if (code) { e.preventDefault(); held.delete(which(e)); this.send({ t: 'key', a: 1, code, meta: +e.shiftKey }) }
      if (e.key === 'Meta') rest() // a Mac does not say that a key comes up while Cmd is down
    }
    for (const el of [canvas, field] as HTMLElement[]) {
      el.addEventListener('keydown', keydown, on)
      el.addEventListener('keyup', keyup, on)
      el.addEventListener('blur', rest, on)
    }
    // An app can read what was copied outside of the device only once somebody has pasted it.
    const pasted = (e: ClipboardEvent) => { const s = e.clipboardData?.getData('text') ?? ''; if (s) this.send({ t: 'clip', s }); return s }
    canvas.addEventListener('paste', e => { e.preventDefault(); this.type(pasted(e)) }, on)
    field.addEventListener('paste', pasted, on)

    field.addEventListener('compositionstart', () => { this.composing = true; this.send({ t: 'compose', s: '' }) }, on)
    field.addEventListener('compositionupdate', e => { if (this.composing) this.send({ t: 'compose', s: e.data }) }, on)
    field.addEventListener('compositionend', e => {
      if (!this.composing) return
      this.composing = false
      this.send({ t: e.data ? 'text' : 'compose', s: e.data })
      field.value = this.typed = ''
    }, on)
    // works for every keyboard: compare with what was there
    field.addEventListener('input', e => {
      if (this.composing || (e as InputEvent).isComposing) return
      const { erase, insert } = textDiff(this.typed, field.value)
      for (let i = 0; i < erase; i++) this.press(KEY.del)
      this.type(insert)
      this.typed = field.value
    }, on)

    document.addEventListener('visibilitychange', () => { if (document.hidden) this.save() }, on)
  }

  /** Opens the layer in which keys are given to places on the screen, for games that are made for fingers. */
  gameKeys() {
    this.press(KEY.gameKeys, 0x3001)
  }

  // ---- sound ----

  /** A browser lets a page make sound only after somebody has touched it. */
  private wake() {
    if (!this.audio) {
      this.audio = new AudioContext({ sampleRate: 48000 })
      this.gain = this.audio.createGain()
      this.gain.gain.value = this.volume
      this.gain.connect(this.audio.destination)
      this.send({ t: 'sound' })
    }
    if (this.audio.state === 'suspended') void this.audio.resume()
  }

  /** An app records, or none does any more. The browser asks before it lets this page hear anything. */
  private async listenFor(on: boolean) {
    this.wants = on
    if (!on) { this.deafen?.(); this.deafen = null; deviceState.patch({ listening: false }); return }
    if (this.deafen) return
    const ends: (() => void)[] = []
    const end = () => { for (const f of ends.splice(0)) f() }
    this.deafen = end
    try {
      // an app that has given up meanwhile and tries again waits for the same answer: nobody is asked twice
      this.asking ??= navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }).finally(() => { this.asking = null })
      const heard = await this.asking
      if (this.wants && this.deafen !== end) return
      ends.push(() => { for (const track of heard.getTracks()) track.stop() })
      const audio = new AudioContext({ sampleRate: 48000 })
      ends.push(() => void audio.close())
      await audio.audioWorklet.addModule(new URL('microphone.js', document.baseURI).href)
      // the app may have ended meanwhile
      if (!this.wants || this.deafen !== end) return end()
      const node = new AudioWorkletNode(audio, 'microphone', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
      node.port.onmessage = (e: MessageEvent<Int16Array>) => this.send({ t: 'heard', pcm: e.data }, [e.data.buffer])
      audio.createMediaStreamSource(heard).connect(node)
      if (audio.state === 'suspended') await audio.resume()
      deviceState.patch({ listening: true })
    } catch (e) {
      end()
      if (this.deafen === end) this.deafen = null
      if (!this.wants) return
      this.send({ t: 'heard' })
      const refused = e instanceof DOMException && e.name === 'NotAllowedError'
      toast.error(refused ? 'The browser does not let this page hear the microphone' : 'There is no microphone to listen to', { description: refused ? 'The app hears silence. Allow the microphone for this site, then start again in the app.' : undefined })
    }
  }

  /** An app looks through the camera in front or the one at the back, or none does any more. The browser asks before it lets this page see anything. */
  private watchFor(on: boolean, front = false) {
    this.eye?.stop()
    this.eye = null
    deviceState.patch({ watching: false })
    if (!on) return
    const eye = watch(front, (picture, why) => {
      if (this.eye !== eye) return picture?.close()
      if (picture) {
        if (!deviceState.get().watching) deviceState.patch({ watching: true })
        return this.send({ t: 'seen', bmp: picture }, [picture])
      }
      this.eye = null
      deviceState.patch({ watching: false })
      this.send({ t: 'seen' })
      const refused = why instanceof DOMException && why.name === 'NotAllowedError'
      toast.error(refused ? 'The browser does not let this page use the camera' : 'There is no camera to use', { description: refused ? 'Allow the camera for this site, then open it again in the app.' : undefined })
    })
    this.eye = eye
  }

  setVolume(volume: number) {
    this.volume = volume
    if (this.gain) this.gain.gain.value = volume
  }

  /** 48 kHz, left and right in turn. Pieces follow each other without a gap. */
  private play(pcm: Int16Array) {
    const { audio, gain } = this
    if (!audio || !gain || audio.state !== 'running') return
    const n = pcm.length / 2
    const buffer = audio.createBuffer(2, n, 48000)
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1), now = audio.currentTime
    for (let i = 0; i < n; i++) { left[i] = pcm[2 * i] / 32768; right[i] = pcm[2 * i + 1] / 32768 }
    if (this.heard < now + 0.01) this.heard = now + 0.06
    else if (this.heard > now + 0.4) return
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.connect(gain)
    source.start(this.heard)
    this.heard += n / 48000
  }

  // ---- pictures ----

  /** The canvas belongs to the worker, so its picture is copied before anything can read it. */
  private copy(into?: HTMLCanvasElement) {
    const copy = into ?? document.createElement('canvas')
    if (copy.width !== this.canvas.width) copy.width = this.canvas.width
    if (copy.height !== this.canvas.height) copy.height = this.canvas.height
    copy.getContext('2d')!.drawImage(this.canvas, 0, 0)
    return copy
  }

  screenshot(): Promise<Blob> {
    return new Promise((done, failed) => this.copy().toBlob(b => (b ? done(b) : failed(new Error('The browser gave no picture.'))), 'image/png'))
  }

  startRecording() {
    if (this.recorder) return
    const film = this.copy()
    const stream = film.captureStream(30)
    if (this.audio && this.gain) {
      const out = this.audio.createMediaStreamDestination()
      this.gain.connect(out)
      for (const track of out.stream.getAudioTracks()) stream.addTrack(track)
    }
    const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t))
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
    const parts: Blob[] = []
    let frame = 0
    const draw = () => { this.copy(film); frame = requestAnimationFrame(draw) }
    recorder.ondataavailable = e => parts.push(e.data)
    recorder.onstop = () => {
      cancelAnimationFrame(frame)
      for (const track of stream.getTracks()) track.stop()
      this.recorder = null
      deviceState.patch({ recording: false })
      if (!this.ending.signal.aborted) download(new Blob(parts, { type: recorder.mimeType }), `phonetab-${stamp()}.${recorder.mimeType.includes('mp4') ? 'mp4' : 'webm'}`)
    }
    draw()
    recorder.start(1000)
    this.recorder = recorder
    deviceState.patch({ recording: true })
  }

  stopRecording() {
    if (this.recorder?.state === 'recording') this.recorder.stop()
  }
}

export const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')

export function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

export const downloadProgress = (p: NonNullable<DeviceState['progress']>) => `${megabytesOfDownload(p.got)} of ${megabytesOfDownload(p.of)} MB`
