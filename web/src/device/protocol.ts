// The messages of Tinydroid's device.js, as of the pinned commit. PhoneTab speaks this protocol and does not change it.

export interface PackList {
  packs: { file: string; size: number }[]
  /** path of a bundled app in the device -> index of its pack */
  apps: Record<string, number>
  /** set by the stand-in runtime that development and the tests use */
  demo?: boolean
}

export interface Stats {
  used: number
  linear: number
  mapped: number
  read: number
  heap: number
  classes: number
  insns: number
  threads: number
  fps: number
  /** milliseconds of the last second that the device was computing */
  busy: number
  disk: boolean
  stored: number
}

export type ToDevice =
  | {
      t: 'init'
      canvas: OffscreenCanvas
      dpi: number
      wasm: string
      packs: { url: string; size: number }[]
      apps: Record<string, number>
      forget: boolean
      level: number
      trace: number
      /** false: the processor draws what apps draw with OpenGL */
      gl: boolean
      /** translate the code of apps into WebAssembly while they run */
      quick: boolean
      /** whether there could be a microphone for apps */
      mic: boolean
      /** and a camera */
      cam: boolean
      /** whether the browser knows Bluetooth */
      blue: boolean
      /** address of the relay that connections go through; null: there is no network */
      relay: string | null
      open?: string
    }
  | { t: 'open'; what: string }
  | { t: 'add'; file: File }
  | { t: 'add'; files: File[] }
  | { t: 'remove'; paths: string[] }
  /** what somebody pastes: apps have it in their clipboard from now on */
  | { t: 'clip'; s: string }
  /** a notification that the page shows was clicked */
  | { t: 'note'; key: string }
  /** what the microphone hears, 48 kHz; without `pcm`: this page may not listen */
  | { t: 'heard'; pcm?: Int16Array }
  /** what the camera sees, upright; without `bmp`: this page may not look, or there is no camera */
  | { t: 'seen'; bmp?: ImageBitmap }
  /** latitude, longitude, and how many metres that may be off */
  | { t: 'place'; at: [number, number, number] | null }
  /** acceleration, turning, and how it is held: x y z, x y z, x y z w */
  | { t: 'sense'; d: number[] }
  /** a controller: `on` with its name, `off`, `k` with a key, `m` with its sticks */
  | { t: 'pad'; s: string }
  /** news of Bluetooth devices, as JSON */
  | { t: 'blue'; s: string }
  | { t: 'wipe' }
  | { t: 'save' }
  | { t: 'sound' }
  /** `at`: when, in ms since 1970. `who`: a further finger; without it, the first one */
  | { t: 'touch'; a: 0 | 1 | 2 | 3; x: number; y: number; at?: number; who?: number }
  | { t: 'wheel'; x: number; y: number; dx: number; dy: number; notch: number }
  | { t: 'key'; a: 0 | 1; code: number; meta: number }
  | { t: 'text'; s: string }
  | { t: 'compose'; s: string }

export interface FromDevice {
  pcm?: Int16Array
  /** the app has taken the last picture of the camera */
  look?: 1
  log?: string
  prio?: number
  stats?: Stats
  load?: number
  of?: number
  what?: number
  starting?: string
  taken?: 1
  booted?: number
  ms?: number
  ready?: 1
  disk?: boolean
  apks?: string[]
  turned?: [number, number]
  added?: string
  /** all apps that somebody has installed, after a change */
  installed?: string[]
  /** text that an app has copied */
  clip?: string
  /** what an app wants of Bluetooth devices, as JSON */
  blue?: string
  /** a notification: its key, title and text */
  note?: [string, string, string]
  /** the app that it comes from, if that is not the one in front */
  behind?: string
  /** apps that wait in memory, and whether they go on there */
  aside?: { path: string; works: boolean }[]
  /** the key of one that is gone */
  unnote?: string
  /** a file that an app hands out: its name; what is in it is `blob` */
  file?: string
  blob?: Blob
  /** the name of a file that found no place in the device */
  unkept?: string
  wiped?: 1
  event?: string
}

/** What the device can install: an app in one file, or a package with one in several parts */
export const isApp = (name: string) => /\.(apk|xapk|apks|apkm)$/i.test(name)

/** Android key codes that the workspace sends itself. */
export const KEY = { home: 3, back: 4, recents: 187, del: 67, gameKeys: 139 } as const

const NAMED: Record<string, number> = {
  Backspace: 67, Enter: 66, Tab: 61, Escape: 4, ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22,
  Delete: 112, Home: 122, End: 123, PageUp: 92, PageDown: 93,
}
const BY_PLACE: Record<string, number> = { Space: 62, ShiftLeft: 59, ShiftRight: 60, ControlLeft: 113 }

/**
 * The Android key for a key of the keyboard. While a text is being written only the named keys are keys;
 * otherwise letters and digits are keys as well, as games want them.
 */
export function keyCode(e: Pick<KeyboardEvent, 'key' | 'code'>, writing: boolean): number | undefined {
  if (NAMED[e.key] || writing) return NAMED[e.key]
  const letter = e.key > '~' && /^Key[A-Z]$/.test(e.code) ? e.code[3] : e.key.toUpperCase()
  if (/^[A-Z]$/.test(letter)) return letter.charCodeAt(0) - 65 + 29
  if (/^Digit\d$/.test(e.code)) return +e.code[5] + 7
  return BY_PLACE[e.code]
}

/** A wheel is a finger that drags. Chrome counts in pixels, Firefox in lines, so both become pixels first. */
export function wheelDrag(e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>) {
  const k = [1, 33, 400][e.deltaMode] || 1
  const far = (d: number) => -Math.max(-120, Math.min(120, d * k)) * 1.4
  return { dx: far(e.deltaX), dy: far(e.deltaY), notch: +((Math.abs(e.deltaY) + Math.abs(e.deltaX)) * k >= 50) }
}

/** Two fingers that lie beside each other around a point, `apart` pixels each, but on the screen */
export function pair(x: number, y: number, apart: number, width: number) {
  const on = (v: number) => Math.max(1, Math.min(width - 1, v))
  return [{ x: on(x - apart), y }, { x: on(x + apart), y }] as const
}

/** What a text field has to send so that the device holds `now` after it held `before`. */
export function textDiff(before: string, now: string) {
  let same = 0
  while (same < now.length && same < before.length && now[same] === before[same]) same++
  return { erase: before.length - same, insert: now.slice(same) }
}
