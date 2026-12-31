import { RotateCcw, Vibrate } from 'lucide-react'
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { deviceState } from '@/device/device'
import { askForMotion, hold, mayAsk, REST, shake } from '@/device/motion'
import { useStore } from '@/lib/store'

const SIZE = 104, FAR = 60
const clamp = (v: number) => Math.max(-FAR, Math.min(FAR, v))

/** Holds the device another way, for as long as an app wants to know that. On a phone it is the phone itself that counts. */
export function Tilt() {
  const sensing = useStore(deviceState, s => s.sensing)
  const { beta, gamma } = useStore(hold)
  const pad = useRef<HTMLDivElement>(null)
  if (!sensing) return null

  const lean = (x: number, y: number) => hold.set({ alpha: 0, gamma: clamp(x), beta: REST.beta + clamp(y) })
  const drag = (e: PointerEvent) => {
    if (!e.buttons) return
    const r = pad.current!.getBoundingClientRect()
    lean(((e.clientX - r.left) / r.width - 0.5) * 2 * FAR, -((e.clientY - r.top) / r.height - 0.5) * 2 * FAR)
  }
  const step = (e: KeyboardEvent) => {
    const [x, y] = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key] ?? [0, 0]
    if (!x && !y) return
    e.preventDefault()
    lean(gamma + x, beta - REST.beta + y)
  }
  const x = Math.round(gamma), y = Math.round(beta)

  return (
    <section aria-label="Tilt the device" className="absolute right-4 bottom-4 z-10 w-[128px] rounded-lg border bg-background p-3 max-sm:right-2 max-sm:bottom-2">
      <h2 className="mb-2 font-semibold">Tilt</h2>
      <div
        ref={pad}
        role="application"
        tabIndex={0}
        aria-label={`Arrow keys tilt the device. Sideways ${x} degrees, upright ${y} degrees`}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag(e) }}
        onPointerMove={drag}
        onKeyDown={step}
        className="relative cursor-crosshair touch-none rounded-md border border-input bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ height: SIZE }}
      >
        <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-border" />
        <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-border" />
        <span aria-hidden className="absolute size-4 -translate-1/2 rounded-full bg-primary" style={{ left: `${50 + (gamma / FAR) * 42}%`, top: `${50 - ((beta - REST.beta) / FAR) * 42}%` }} />
      </div>
      <p aria-hidden className="mt-1.5 flex justify-between text-[11px] text-muted-foreground"><span>{x}° side</span><span>{y}° up</span></p>
      <div className="mt-2 flex gap-1.5">
        <Button variant="outline" size="icon" className="h-7 flex-1" aria-label="Hold it as before" onClick={() => hold.set(REST)}><RotateCcw /></Button>
        <Button variant="outline" size="icon" className="h-7 flex-1" aria-label="Shake it" onClick={shake}><Vibrate /></Button>
      </div>
      {mayAsk() && <Button variant="outline" size="sm" className="mt-1.5 w-full" onClick={() => void askForMotion().catch(() => {})}>Use this phone</Button>}
    </section>
  )
}
