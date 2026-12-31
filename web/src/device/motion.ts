import { createStore } from '../lib/store.ts'

/** How somebody holds the device, in degrees as browsers count them: `beta` tips its top up, `gamma` its right side down, `alpha` turns it to the left. */
export interface Hold { alpha: number; beta: number; gamma: number }
/** Half upright, as a phone lies in a hand */
export const REST: Hold = { alpha: 0, beta: 45, gamma: 0 }
export const hold = createStore<Hold>(REST)

const G = 9.80665, RAD = Math.PI / 180
type Quat = [number, number, number, number]

/** The turn from the device to the world (east, north, up): x, y, z, w */
export function turn({ alpha, beta, gamma }: Hold): Quat {
  const [a, b, c] = [alpha, beta, gamma].map(d => (d * RAD) / 2)
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)]
  return [ca * sb * cc - sa * cb * sc, ca * cb * sc + sa * sb * cc, ca * sb * sc + sa * cb * cc, ca * cb * cc - sa * sb * sc]
}

/** What holds the device against gravity, as its sensor feels that */
export const lift = ([x, y, z, w]: Quat) => [2 * (x * z - y * w) * G, 2 * (y * z + x * w) * G, (1 - 2 * (x * x + y * y)) * G]

/** How fast it turned from one position to another within `dt` seconds, around its own axes, rad/s */
export function spin(p: Quat, q: Quat, dt: number) {
  const s = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0 ? -1 : 1
  const [ax, ay, az, aw] = [-p[0], -p[1], -p[2], p[3]], [bx, by, bz, bw] = q.map(v => v * s)
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw].map(v => (2 * v) / dt)
}

/** Some browsers ask before they tell, and only when somebody has touched something. */
type Asks = { requestPermission?: () => Promise<string> }
export const mayAsk = () => matchMedia('(pointer: coarse)').matches && typeof DeviceMotionEvent !== 'undefined' && !!(DeviceMotionEvent as Asks).requestPermission
export const askForMotion = () => Promise.all([(DeviceMotionEvent as Asks).requestPermission!(), (DeviceOrientationEvent as Asks).requestPermission!()])

let shaking = 0
/** As if somebody shook the device for a second */
export const shake = () => { shaking = performance.now() + 900 }

/** Say fifty times a second how the device moves: as this one does if it has sensors, and otherwise as `hold` says. */
export function follow(say: (d: number[]) => void) {
  let real: Hold | null = null, was = turn(hold.get()), at = performance.now()
  const held = (e: DeviceOrientationEvent) => { if (e.beta !== null && e.gamma !== null) real = { alpha: e.alpha ?? 0, beta: e.beta, gamma: e.gamma } }
  // Safari counts what pulls and not what holds
  const sign = /Apple/.test(navigator.vendor) ? -1 : 1
  let felt: number[] | null = null, spun = [0, 0, 0]
  const moved = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity, r = e.rotationRate
    if (a?.x == null || a.y == null || a.z == null) return
    felt = [a.x * sign, a.y * sign, a.z * sign]
    spun = [r?.beta ?? 0, r?.gamma ?? 0, r?.alpha ?? 0].map(v => v * RAD)
  }
  addEventListener('deviceorientation', held)
  addEventListener('devicemotion', moved)
  const timer = setInterval(() => {
    const now = performance.now(), dt = Math.max(0.005, (now - at) / 1000)
    at = now
    const q = turn(real ?? hold.get())
    if (felt && real) say([...felt, ...spun, ...q])
    else {
      const jolt = now < shaking ? 24 * Math.sin(now / 28) : 0, up = lift(q)
      say([up[0] + jolt, up[1] + jolt / 3, up[2], ...spin(was, q, dt), ...q])
    }
    was = q
  }, 20)
  return () => { clearInterval(timer); removeEventListener('deviceorientation', held); removeEventListener('devicemotion', moved) }
}
