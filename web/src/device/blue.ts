// Bluetooth for apps, through the browser's own (Web Bluetooth, which TypeScript does not know). What goes over the line is described in runtime/java/Blue.java.

interface Descriptor { uuid: string; readValue(): Promise<DataView>; writeValue(v: BufferSource): Promise<void> }
interface Characteristic extends EventTarget {
  uuid: string; value?: DataView; properties: Record<string, boolean>
  getDescriptors(): Promise<Descriptor[]>; readValue(): Promise<DataView>; writeValueWithResponse(v: BufferSource): Promise<void>; writeValueWithoutResponse(v: BufferSource): Promise<void>
  startNotifications(): Promise<unknown>; stopNotifications(): Promise<unknown>
}
interface Service { uuid: string; getCharacteristics(): Promise<Characteristic[]> }
interface Peer extends EventTarget { id: string; name?: string; gatt: { connected: boolean; connect(): Promise<unknown>; disconnect(): void; getPrimaryServices(): Promise<Service[]> } }
type Filter = { services?: string[]; name?: string; manufacturerData?: { companyIdentifier: number }[] }
interface Bluetooth { requestDevice(o: { filters?: Filter[]; acceptAllDevices?: boolean; optionalServices: string[] }): Promise<Peer>; getDevices?(): Promise<Peer[]> }
type Navi = Navigator & { bluetooth?: Bluetooth }
export const hasBluetooth = () => !!(navigator as Navi).bluetooth

/** What an app looks for: any of these, or everything if there are none */
export interface Want { service?: string; name?: string; maker?: number; a?: string }
type Order = { op: string; a: string; h: number; d: number; v: string; quick: boolean; on: boolean; want: Want[]; uuids: string[] }

const BASE = '-0000-1000-8000-00805f9b34fb', LISTENS = `00002902${BASE}`
const short = (n: number) => n.toString(16).padStart(8, '0') + BASE
/** A browser opens only the services that were named when the device was chosen: those of the standard, some that many gadgets have, and what the code of the app names */
const KNOWN = [...Array.from({ length: 0x60 }, (_, i) => 0x1800 + i), 0xffe0, 0xffe5, 0xfff0, 0xffb0, 0xffa0, 0xffd0, 0xffd5, 0xae00, 0xae30, 0xfee0, 0xfee1, 0xfee7, 0xfeaa, 0xfe59, 0xfe9f, 0xfd6f].map(short)
const NORDIC = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
export const services = (uuids: string[], want: Want[] = []) => [...new Set([...KNOWN, NORDIC, ...uuids, ...want.flatMap(w => w.service ?? [])])]

/** The filters of the browser. Those that say nothing it understands mean that anything will do. */
export function filters(want: Want[]): Filter[] | null {
  const all = want.map(w => ({ ...(w.service && { services: [w.service] }), ...(w.name && { name: w.name }), ...(w.maker !== undefined && { manufacturerData: [{ companyIdentifier: w.maker }] }) }))
  return all.length && all.every(f => Object.keys(f).length) ? all : null
}

/** An address for a device that the browser knows by a name of its own: always the same one, and marked as nobody's */
export function address(id: string) {
  let a = 0x811c9dc5, b = 0x9e3779b9
  for (const c of id) { a = Math.imul(a ^ c.charCodeAt(0), 0x01000193); b = Math.imul(b ^ c.charCodeAt(0), 0x85ebca6b) ^ (b >>> 13) }
  const hex = ((a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')).slice(0, 10).toUpperCase()
  return ['C2', ...hex.match(/../g)!].join(':')
}

const BITS = { broadcast: 1, read: 2, writeWithoutResponse: 4, write: 8, notify: 16, indicate: 32, authenticatedSignedWrites: 64 }
const pack = (v?: DataView) => (v ? btoa(String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset, v.byteLength))) : '')
const unpack = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

export class Blue {
  private readonly peers = new Map<string, Peer>()
  private readonly things = new Map<string, Characteristic | Descriptor>()
  private readonly ears = new Map<string, () => void>()
  /** connections that wait until somebody has chosen the device again */
  private readonly waiting = new Set<string>()
  private uuids: string[] = []
  private last = 0
  private readonly say: (s: string) => void
  /** An app looks for these, or for nothing any more */
  private readonly seek: (want: Want[] | null) => void

  constructor(say: (s: string) => void, seek: (want: Want[] | null) => void) {
    this.say = say
    this.seek = seek
  }

  private tell(ev: string, a: string, more: object = {}) { this.say(JSON.stringify({ ev, a, ...more })) }

  /** Has to be called by a click. The browser shows what is around, and only the chosen one is known to apps. */
  async choose(want: Want[]) {
    const only = filters(want)
    const peer = await (navigator as Navi).bluetooth!.requestDevice({ ...(only ? { filters: only } : { acceptAllDevices: true }), optionalServices: services(this.uuids, want) })
    const a = this.know(peer)
    this.tell('found', a, { name: peer.name ?? null, services: only ? want.flatMap(w => w.service ?? []) : [] })
    if (this.waiting.delete(a)) void this.open(a)
    // it was another one than that of last time
    for (const other of this.waiting) this.tell('open', other, { ok: false })
    this.waiting.clear()
  }

  /** Nobody has chosen anything: who waits for a device hears that it does not answer. */
  refuse() {
    for (const a of this.waiting) this.tell('open', a, { ok: false })
    this.waiting.clear()
  }

  private know(peer: Peer) {
    const a = address(peer.id)
    if (this.peers.get(a) !== peer) {
      this.peers.set(a, peer)
      peer.addEventListener('gattserverdisconnected', () => { this.forget(a); this.tell('gone', a) })
    }
    return a
  }

  private forget(a: string) {
    for (const [k, end] of this.ears) if (k.startsWith(a)) { end(); this.ears.delete(k) }
    for (const k of this.things.keys()) if (k.startsWith(a)) this.things.delete(k)
  }

  private async open(a: string) {
    if (!this.peers.has(a)) for (const p of await (navigator as Navi).bluetooth?.getDevices?.().catch(() => []) ?? []) this.know(p)
    const peer = this.peers.get(a)
    if (!peer) { this.waiting.add(a); this.seek([]); return }
    await peer.gatt.connect().then(() => this.tell('open', a), () => this.tell('open', a, { ok: false }))
  }

  private async find(a: string) {
    const list: object[] = []
    this.forget(a)
    try {
      for (const s of await this.peers.get(a)!.gatt.getPrimaryServices()) {
        const chars: object[] = []
        const h = ++this.last
        // (a service without any answers with an error)
        for (const c of await s.getCharacteristics().catch(() => [])) {
          const n = ++this.last, p = Object.entries(BITS).reduce((sum, [name, bit]) => sum + (c.properties[name] ? bit : 0), 0)
          this.things.set(`${a}/${n}`, c)
          const descs = (await c.getDescriptors().catch(() => [])).map(d => { this.things.set(`${a}/${++this.last}`, d); return { u: d.uuid, h: this.last } })
          // where apps switch on that they are told of changes
          if (p & 48 && !descs.some(d => d.u === LISTENS)) descs.push({ u: LISTENS, h: ++this.last })
          chars.push({ u: c.uuid, h: n, p, descs })
        }
        list.push({ u: s.uuid, h, chars })
      }
      this.tell('services', a, { list })
    } catch { this.tell('services', a, { ok: false, list }) }
  }

  private async hear(a: string, h: number, d: number, on: boolean) {
    const key = `${a}/${h}`, c = this.things.get(key) as Characteristic
    try {
      this.ears.get(key)?.()
      this.ears.delete(key)
      if (on) {
        const heard = () => this.tell('value', a, { h, v: pack(c.value) })
        c.addEventListener('characteristicvaluechanged', heard)
        this.ears.set(key, () => c.removeEventListener('characteristicvaluechanged', heard))
        await c.startNotifications()
      } else await c.stopNotifications()
      this.tell('wrote', a, { h: d })
    } catch { this.tell('wrote', a, { h: d, ok: false }) }
  }

  async order(line: string) {
    const { op, a, h, d, v, quick, on, want, uuids } = JSON.parse(line) as Order
    if (uuids) this.uuids = uuids
    const it = this.things.get(`${a}/${h}`)
    switch (op) {
      case 'scan': return this.seek(want)
      case 'stop': if (!this.waiting.size) this.seek(null); return
      case 'open': return this.open(a)
      case 'close': this.waiting.delete(a); if (this.peers.get(a)?.gatt.connected) this.peers.get(a)!.gatt.disconnect(); else this.tell('gone', a); return
      case 'find': return this.find(a)
      case 'hear': return this.hear(a, h, d, on)
      case 'read': return this.told('read', a, h, async () => ({ v: pack(await it!.readValue()) }))
      case 'write': return this.told('wrote', a, h, async () => { const b = unpack(v); await ('writeValue' in it! && !('properties' in it) ? it.writeValue(b) : (it as Characteristic)[quick ? 'writeValueWithoutResponse' : 'writeValueWithResponse'](b)) })
    }
  }

  private told(ev: string, a: string, h: number, work: () => Promise<object | void>) { return work().then(more => this.tell(ev, a, { h, ...more }), () => this.tell(ev, a, { h, ok: false })) }

  /** The app is gone, and with it all that it was connected to. */
  end() {
    this.waiting.clear()
    for (const a of this.peers.keys()) this.forget(a)
    for (const p of this.peers.values()) if (p.gatt.connected) p.gatt.disconnect()
  }
}
