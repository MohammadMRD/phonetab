/** The buttons of a controller, in the order of browsers, as Android's keys. The cross and the two triggers are sticks as well. */
const KEYS = [96, 97, 99, 100, 102, 103, 104, 105, 109, 108, 106, 107, 0, 0, 0, 0, 110]
type Held = Pick<Gamepad, 'axes' | 'buttons'>

const say = (v: number) => String(+(Math.abs(v) < 0.04 ? 0 : v).toFixed(3))
/** Both sticks, the triggers, the cross */
export function sticks({ axes, buttons }: Held) {
  const down = (i: number) => +!!buttons[i]?.pressed
  return [axes[0] ?? 0, axes[1] ?? 0, axes[2] ?? 0, axes[3] ?? 0, buttons[6]?.value ?? 0, buttons[7]?.value ?? 0, down(15) - down(14), down(13) - down(12)].map(say).join(' ')
}
export const pressed = ({ buttons }: Held) => KEYS.map((key, i) => (buttons[i]?.pressed ? key : 0)).filter(Boolean)

/** "Wireless Controller" out of "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)" */
export const padName = (id: string) => id.replace(/\s*\(.*$/, '').trim() || 'Controller'

/** Tell what somebody does with the first controller that the browser knows. */
export function followPad(tell: (s: string) => void) {
  let frame = 0, on = '', was = '', down: number[] = []
  const look = () => {
    const pad = navigator.getGamepads().find(p => p?.connected && p.mapping === 'standard')
    if (!pad) { frame = 0; if (on) tell('off'); on = was = ''; down = []; return }
    if (on !== pad.id) { on = pad.id; tell(`on ${padName(on)}`) }
    // a browser goes on telling when somebody is in another window
    const now = document.hasFocus() ? pressed(pad) : [], axes = document.hasFocus() ? sticks(pad) : sticks({ axes: [], buttons: [] })
    for (const key of down) if (!now.includes(key)) tell(`k 1 ${key}`)
    for (const key of now) if (!down.includes(key)) tell(`k 0 ${key}`)
    down = now
    if (axes !== was) { was = axes; tell(`m ${axes}`) }
    frame = requestAnimationFrame(look)
  }
  const begin = () => { if (!frame) frame = requestAnimationFrame(look) }
  addEventListener('gamepadconnected', begin)
  begin()
  return () => { cancelAnimationFrame(frame); removeEventListener('gamepadconnected', begin) }
}

/** Let the controller shake: for how long, and how long not, in turn */
export function rumble(ms: number[]) {
  const motor = navigator.getGamepads?.().find(p => p?.connected)?.vibrationActuator
  if (!motor) return false
  let at = 0
  ms.forEach((duration, i) => { if (i % 2 === 0 && duration) setTimeout(() => void motor.playEffect('dual-rumble', { duration, strongMagnitude: 0.8, weakMagnitude: 0.6 }).catch(() => {}), at); at += duration })
  return true
}
