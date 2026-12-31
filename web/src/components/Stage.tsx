import { Mic, Camera, Circle, Webcam, Gamepad2, Keyboard, Maximize, Minimize, Square, Triangle, Video, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { deviceState, download, downloadProgress, stamp, type DeviceState } from '@/device/device'
import { KEY } from '@/device/protocol'
import { current, restart } from '@/device/session'
import { appInfo } from '@/lib/catalog'
import { megabytes } from '@/lib/format'
import { SCREENS, settings } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { AppIcon } from './panels/Apps'
import { Seek } from './Seek'
import { Tilt } from './Tilt'

const BEZEL = 10, KEYS = 44, GUTTER = 30, PLATE = 76, LINE = 28, MARGIN = 24

type Mood = 'running' | 'waiting' | 'stopped'
function status(s: Pick<DeviceState, 'phase' | 'drawn'>): { mood: Mood; label: string } {
  if (s.phase === 'failed' || s.phase === 'stopped') return { mood: 'stopped', label: 'Stopped' }
  if (s.phase === 'taken') return { mood: 'waiting', label: 'Waiting' }
  if (s.phase === 'loading') return { mood: 'waiting', label: 'Loading' }
  if (s.phase === 'running' && s.drawn) return { mood: 'running', label: 'Running' }
  return { mood: 'waiting', label: 'Starting' }
}

/** A tool of the toolbar. While it cannot be used it stays reachable and says why, instead of going silent. */
function Tool({ label, off, onClick, className, children, ...props }: { label: string; off?: string | false; children: ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-disabled={off ? true : undefined}
          onClick={off ? undefined : onClick}
          className={cn(off && 'cursor-default text-muted-foreground/60 hover:bg-transparent hover:text-muted-foreground/60 active:translate-y-0', className)}
          {...props}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{off ? `${label}. ${off}` : label}</TooltipContent>
    </Tooltip>
  )
}

function Toolbar({ stage }: { stage: RefObject<HTMLDivElement | null> }) {
  const app = useStore(deviceState, s => s.app)
  const phase = useStore(deviceState, s => s.phase)
  const drawn = useStore(deviceState, s => s.drawn)
  const demo = useStore(deviceState, s => s.demo)
  const listening = useStore(deviceState, s => s.listening)
  const watching = useStore(deviceState, s => s.watching)
  const recording = useStore(deviceState, s => s.recording)
  const muted = useStore(settings, s => s.muted)
  const [full, setFull] = useState(false)
  const { mood, label } = status({ phase, drawn })
  const live = phase === 'running' && drawn
  const notYet = !live && 'The device is not running yet.'
  const device = () => current.get()

  useEffect(() => {
    const heard = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', heard)
    return () => document.removeEventListener('fullscreenchange', heard)
  }, [])

  const save = async () => {
    try {
      download(await device()!.screenshot(), `phonetab-${stamp()}.png`)
    } catch (e) {
      toast.error('The picture could not be taken', { description: String(e) })
    }
  }
  const copy = async () => {
    try {
      // the promise goes in unresolved: Safari wants the clipboard asked for while the click is still being handled
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': device()!.screenshot() })])
      toast.success('Picture copied')
    } catch {
      toast.error('The browser did not allow copying', { description: 'Save the picture as a file instead.' })
    }
  }
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen())?.catch(() => toast.error('Full screen is not allowed here'))

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-background pr-2 pl-4">
      {app ? <AppIcon path={app} className="size-6" /> : null}
      <h1 className="min-w-0 truncate text-[15px] font-semibold">{app ? appInfo(app).name : 'Home screen'}</h1>
      <p className="flex shrink-0 items-center gap-1.5 text-muted-foreground" aria-live="polite">
        <span className={cn('size-2 rounded-full', mood === 'running' && 'bg-running', mood === 'waiting' && 'animate-pulse bg-waiting', mood === 'stopped' && 'bg-destructive')} />
        <span className="max-[420px]:sr-only">{label}</span>
      </p>
      {listening && <p role="status" className="flex shrink-0 items-center gap-1 rounded-sm bg-destructive/10 px-1.5 py-0.5 text-[11px] font-semibold text-destructive"><Mic className="size-3" aria-hidden />Microphone on</p>}
      {watching && <p role="status" className="flex shrink-0 items-center gap-1 rounded-sm bg-destructive/10 px-1.5 py-0.5 text-[11px] font-semibold text-destructive"><Webcam className="size-3" aria-hidden />Camera on</p>}
      {demo && <p className="shrink-0 rounded-sm bg-waiting/15 px-1.5 py-0.5 text-[11px] font-semibold text-waiting-foreground">Stand-in<span className="max-sm:hidden">, no Android</span></p>}

      <div className="ml-auto flex items-center gap-0.5">
        {live ? (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Take a picture of the screen"><Camera /></Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>Take a picture of the screen</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={save}>Save as a PNG file</DropdownMenuItem>
              <DropdownMenuItem onSelect={copy}>Copy to the clipboard</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Tool label="Take a picture of the screen" off={notYet}><Camera /></Tool>
        )}
        {recording ? (
          <Button variant="destructive" size="sm" onClick={() => device()?.stopRecording()}>
            <Square data-icon="inline-start" className="fill-current" />
            Stop recording
          </Button>
        ) : (
          <Tool label="Record the screen as a video" off={notYet} className="max-sm:hidden" onClick={() => device()?.startRecording()}><Video /></Tool>
        )}
        <Tool label={muted ? 'Turn the sound on' : 'Turn the sound off'} aria-pressed={muted} onClick={() => settings.patch({ muted: !muted })}>{muted ? <VolumeX /> : <Volume2 />}</Tool>
        <Tool label="Give keys to places on the screen, for games" off={notYet || (!app && 'Open an app first.')} className="max-sm:hidden" onClick={() => { device()?.gameKeys(); device()?.focus() }}><Gamepad2 /></Tool>
        <Tool label={full ? 'Leave full screen' : 'Full screen'} onClick={toggleFull}>{full ? <Minimize /> : <Maximize />}</Tool>
      </div>
    </header>
  )
}

/** What lies over the glass until the app has drawn its first picture. */
function Curtain() {
  const s = useStore(deviceState)
  const [sec, setSec] = useState(0)
  const waiting = s.phase === 'starting' || (s.phase === 'running' && !s.drawn)
  useEffect(() => {
    if (!waiting) return
    const count = () => setSec(Math.round((performance.now() - s.since) / 1000))
    count()
    const timer = setInterval(count, 500)
    return () => clearInterval(timer)
  }, [waiting, s.since])

  let title = '', detail = '', bar: number | null = null, again = false
  if (s.phase === 'loading') {
    title = s.progress ? `Loading ${s.progress.what}` : 'Loading the system'
    detail = s.progress ? downloadProgress(s.progress) : ''
    bar = s.progress ? (s.progress.got / s.progress.of) * 100 : 0
  } else if (waiting) {
    title = s.progress ? `Loading ${s.progress.what}` : s.app ? `Opening ${appInfo(s.app).name}` : 'Starting'
    detail = s.progress ? downloadProgress(s.progress) : sec >= 2 ? `${sec} seconds${sec > 6 ? '. A large app prepares itself at its first start.' : ''}` : ''
    bar = s.progress ? (s.progress.got / s.progress.of) * 100 : null
  } else if (s.phase === 'taken') {
    title = 'PhoneTab is open in another tab'
    detail = 'Close that tab, and this one starts.'
  } else if (s.phase === 'stopped') {
    title = 'The device has stopped'
    detail = `${s.problem} It starts again in a moment.`
  } else if (s.phase === 'failed') {
    title = 'The device could not start'
    detail = s.problem
    again = true
  }
  const shown = !!title

  return (
    <div
      aria-live="polite"
      className={cn('absolute inset-0 grid place-content-center justify-items-center gap-3 bg-[#0b1020] p-7 text-center text-white transition-opacity duration-200', !shown && 'pointer-events-none opacity-0')}
    >
      <p className="text-lg leading-tight font-semibold text-balance">{title}</p>
      {bar !== null && (
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bar)}>
          <div className="h-full rounded-full bg-[#3ddc84] transition-[width] duration-200" style={{ width: `${bar}%` }} />
        </div>
      )}
      {detail && <p className="max-w-[28ch] break-words text-[#c3c9d6]">{detail}</p>}
      {again && <Button variant="secondary" className="mt-1" onClick={restart}>Try again</Button>}
    </div>
  )
}

function HardKey({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={onPress}
          className="grid h-full flex-1 place-items-center rounded-md text-[#e4e8f0] outline-none transition-colors duration-150 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/70 active:bg-white/20"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/** One cell of the plate under the device. Its width is fixed, so a figure that changes moves nothing. */
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col justify-center border-l border-muted-foreground/30 px-3 first:border-l-0 first:pl-0">
      <dt className="truncate text-[11px] tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="truncate font-semibold">{children}</dd>
    </div>
  )
}

export function Stage({ glass }: { glass: RefObject<HTMLDivElement | null> }) {
  const stage = useRef<HTMLDivElement>(null)
  const [w, h] = useStore(deviceState, s => s.size)
  const stats = useStore(deviceState, s => s.stats)
  const measures = useStore(settings, s => s.measures)
  const screen = useStore(settings, s => SCREENS[s.screen])
  const [room, setRoom] = useState({ w: 0, h: 0 })

  useLayoutEffect(() => {
    const el = stage.current!
    const see = () => setRoom({ w: el.clientWidth, h: el.clientHeight })
    see()
    const watch = new ResizeObserver(see)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // The largest phone that fits, and never larger than its own pixels.
  const tight = room.w < 520
  const gutter = measures && !tight ? GUTTER : 0
  const edge = tight ? 8 : MARGIN
  const freeW = room.w - 2 * edge - 2 * BEZEL - 2 * gutter
  const freeH = room.h - 2 * edge - BEZEL - 6 - KEYS - gutter - (tight ? LINE : PLATE)
  const width = Math.max(120, Math.floor(Math.min(w, freeW, (freeH * w) / h)))
  const height = Math.round((width * h) / w)
  const scale = `${Math.round((width / w) * 100)}%`
  const device = () => current.get()
  const press = (code: number) => { device()?.press(code); device()?.focus() }
  const rule = 'bg-muted-foreground'

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Toolbar stage={stage} />
      <div ref={stage} className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-stage">
        <Tilt />
        <Seek />
        <div className="relative" style={{ paddingLeft: gutter, paddingRight: gutter, paddingTop: gutter }}>
          {gutter > 0 && (
            <>
              <div aria-hidden className="absolute top-0 flex h-[30px] items-center gap-2 text-[11px] text-muted-foreground transition-[width] duration-200 ease-out" style={{ left: gutter + BEZEL, width }}>
                <span className={cn('h-2.5 w-px', rule)} /><span className={cn('h-px flex-1', rule)} />
                <span><span className="font-semibold text-foreground">{w}</span> px</span>
                <span className={cn('h-px flex-1', rule)} /><span className={cn('h-2.5 w-px', rule)} />
              </div>
              <div aria-hidden className="absolute left-0 flex w-[30px] flex-col items-center gap-2 text-[11px] text-muted-foreground transition-[height] duration-200 ease-out" style={{ top: gutter + BEZEL, height }}>
                <span className={cn('h-px w-2.5', rule)} /><span className={cn('w-px flex-1', rule)} />
                <span className="[writing-mode:vertical-rl] rotate-180"><span className="font-semibold text-foreground">{h}</span> px</span>
                <span className={cn('w-px flex-1', rule)} /><span className={cn('h-px w-2.5', rule)} />
              </div>
            </>
          )}

          <div className="rounded-[26px] bg-[#0b1020] shadow-[0_18px_40px_-18px_rgb(11_16_32/0.55),0_2px_6px_rgb(11_16_32/0.2)] dark:bg-[oklch(0.36_0.04_268)] dark:shadow-[0_22px_44px_-16px_rgb(0_0_0/0.85)]" style={{ padding: `${BEZEL}px ${BEZEL}px 6px` }}>
            <div ref={glass} className="relative overflow-hidden rounded-[17px] bg-[#0b1020] transition-[width,height] duration-200 ease-out has-[canvas:focus-visible]:ring-2 has-[canvas:focus-visible]:ring-ring" style={{ width, height }}>
              <Curtain />
            </div>
            <div className="flex gap-1 pt-1.5" style={{ height: KEYS, width }}>
              <HardKey label="Back" onPress={() => press(KEY.back)}><Triangle className="size-[18px] -rotate-90" strokeWidth={2} /></HardKey>
              <HardKey label="Home" onPress={() => press(KEY.home)}><Circle className="size-[18px]" strokeWidth={2} /></HardKey>
              <HardKey label="Recent apps" onPress={() => press(KEY.recents)}><Square className="size-[17px]" strokeWidth={2} /></HardKey>
              <HardKey label="Keyboard" onPress={() => device()?.showKeyboard()}><Keyboard className="size-5" strokeWidth={1.75} /></HardKey>
            </div>
          </div>
        </div>

        {tight ? (
          <p className="mt-2 text-[11px] text-muted-foreground" style={{ height: LINE - 8 }}>
            <span className="font-semibold text-foreground">{w} × {h}</span> px, shown at {scale}
            {stats && <> · <span className="font-semibold text-foreground">{megabytes(stats.used)}</span> MB</>}
          </p>
        ) : (
          <dl className="mt-6 grid grid-cols-[1.5fr_1fr_1fr_1fr_1fr] border-y border-muted-foreground/70" style={{ width: Math.min(Math.max(width + 2 * BEZEL, 500), room.w - 2 * MARGIN), height: PLATE - 24 - 2 }}>
            <Cell label={screen.label}>{w} × {h} px</Cell>
            <Cell label="Density">{screen.dpi} dpi</Cell>
            <Cell label="Shown at">{scale}</Cell>
            <Cell label="Memory">{stats ? `${megabytes(stats.used)} MB` : '–'}</Cell>
            <Cell label="Frames">{stats ? (stats.fps ? `${stats.fps} fps` : 'idle') : '–'}</Cell>
          </dl>
        )}
      </div>
    </main>
  )
}
