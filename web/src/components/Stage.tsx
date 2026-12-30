import { Camera, Circle, Gamepad2, Keyboard, Maximize, Minimize, Square, Triangle, Video, Volume2, VolumeX } from 'lucide-react'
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

const BEZEL = 10, KEYS = 44, GUTTER = 30, CAPTION = 44, MARGIN = 24

type Mood = 'running' | 'waiting' | 'stopped'
function status(s: Pick<DeviceState, 'phase' | 'drawn'>): { mood: Mood; label: string } {
  if (s.phase === 'failed' || s.phase === 'stopped') return { mood: 'stopped', label: 'Stopped' }
  if (s.phase === 'taken') return { mood: 'waiting', label: 'Waiting' }
  if (s.phase === 'loading') return { mood: 'waiting', label: 'Loading' }
  if (s.phase === 'running' && s.drawn) return { mood: 'running', label: 'Running' }
  return { mood: 'waiting', label: 'Starting' }
}

function Tool({ label, children, ...props }: { label: string; children: ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} {...props}>{children}</Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function Toolbar({ stage }: { stage: RefObject<HTMLDivElement | null> }) {
  const app = useStore(deviceState, s => s.app)
  const phase = useStore(deviceState, s => s.phase)
  const drawn = useStore(deviceState, s => s.drawn)
  const demo = useStore(deviceState, s => s.demo)
  const recording = useStore(deviceState, s => s.recording)
  const muted = useStore(settings, s => s.muted)
  const [full, setFull] = useState(false)
  const { mood, label } = status({ phase, drawn })
  const live = phase === 'running' && drawn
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
      <p className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground max-[420px]:sr-only" aria-live="polite">
        <span className={cn('size-2 rounded-full', mood === 'running' && 'bg-running', mood === 'waiting' && 'animate-pulse bg-waiting', mood === 'stopped' && 'bg-destructive')} />
        {label}
      </p>
      {demo && <p className="shrink-0 rounded-sm max-sm:hidden bg-waiting/15 px-1.5 py-0.5 text-xs font-medium text-waiting">Stand-in, no Android</p>}

      <div className="ml-auto flex items-center gap-0.5">
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Take a picture of the screen" disabled={!live}><Camera /></Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Take a picture of the screen</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={save}>Save as a PNG file</DropdownMenuItem>
            <DropdownMenuItem onSelect={copy}>Copy to the clipboard</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {recording ? (
          <Button variant="destructive" size="sm" onClick={() => device()?.stopRecording()}>
            <Square data-icon="inline-start" className="fill-current" />
            Stop recording
          </Button>
        ) : (
          <Tool label="Record the screen as a video" disabled={!live} className="max-sm:hidden" onClick={() => device()?.startRecording()}><Video /></Tool>
        )}
        <Tool label={muted ? 'Turn the sound on' : 'Turn the sound off'} aria-pressed={muted} onClick={() => settings.patch({ muted: !muted })}>{muted ? <VolumeX /> : <Volume2 />}</Tool>
        <Tool label="Give keys to places on the screen, for games" disabled={!live || !app} className="max-sm:hidden" onClick={() => { device()?.gameKeys(); device()?.focus() }}><Gamepad2 /></Tool>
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
      {detail && <p className="max-w-[28ch] text-[13px] break-words text-[#c3c9d6]">{detail}</p>}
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
  const freeW = room.w - 2 * (tight ? 8 : MARGIN) - 2 * BEZEL - 2 * gutter
  const freeH = room.h - 2 * (tight ? 8 : MARGIN) - BEZEL - 6 - KEYS - gutter - (tight ? 0 : CAPTION)
  const width = Math.max(120, Math.floor(Math.min(w, freeW, (freeH * w) / h)))
  const height = Math.round((width * h) / w)
  const device = () => current.get()
  const press = (code: number) => { device()?.press(code); device()?.focus() }

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Toolbar stage={stage} />
      <div ref={stage} className="relative grid min-h-0 flex-1 place-items-center overflow-hidden bg-stage">
        <div className="relative" style={{ paddingLeft: gutter, paddingRight: gutter, paddingTop: gutter }}>
          {gutter > 0 && (
            <>
              <div aria-hidden className="absolute top-0 flex h-[30px] items-center gap-2 text-[11px] text-muted-foreground" style={{ left: gutter + BEZEL, width }}>
                <span className="h-2 w-px bg-current" /><span className="h-px flex-1 bg-current opacity-50" />
                <span>{w}</span>
                <span className="h-px flex-1 bg-current opacity-50" /><span className="h-2 w-px bg-current" />
              </div>
              <div aria-hidden className="absolute left-0 flex w-[30px] flex-col items-center gap-2 text-[11px] text-muted-foreground" style={{ top: gutter + BEZEL, height }}>
                <span className="h-px w-2 bg-current" /><span className="w-px flex-1 bg-current opacity-50" />
                <span className="[writing-mode:vertical-rl] rotate-180">{h}</span>
                <span className="w-px flex-1 bg-current opacity-50" /><span className="h-px w-2 bg-current" />
              </div>
            </>
          )}

          <div className="rounded-[26px] bg-[#0b1020] shadow-[0_18px_40px_-18px_rgb(11_16_32/0.55),0_2px_6px_rgb(11_16_32/0.2)] dark:bg-[oklch(0.27_0.036_268)] dark:shadow-[0_18px_40px_-18px_rgb(0_0_0/0.7)]" style={{ padding: `${BEZEL}px ${BEZEL}px 6px` }}>
            <div ref={glass} className="relative overflow-hidden rounded-[17px] bg-[#0b1020]" style={{ width, height }}>
              <Curtain />
            </div>
            <div className="flex gap-1 pt-1.5" style={{ height: KEYS, width }}>
              <HardKey label="Back" onPress={() => press(KEY.back)}><Triangle className="size-[18px] -rotate-90" strokeWidth={2} /></HardKey>
              <HardKey label="Home" onPress={() => press(KEY.home)}><Circle className="size-[18px]" strokeWidth={2} /></HardKey>
              <HardKey label="Recent apps" onPress={() => press(KEY.recents)}><Square className="size-[17px]" strokeWidth={2} /></HardKey>
              <HardKey label="Keyboard" onPress={() => device()?.showKeyboard()}><Keyboard className="size-5" strokeWidth={1.75} /></HardKey>
            </div>
          </div>

          {!tight && (
            <div className="mt-3 flex items-baseline justify-between gap-4 border-t border-input pt-2 text-xs text-muted-foreground" style={{ marginLeft: BEZEL, marginRight: BEZEL, height: CAPTION - 12 }}>
              <p className="truncate">
                <span className="font-semibold text-foreground">{screen.label}</span> · {screen.dpi} dpi · shown at {Math.round((width / w) * 100)}%
              </p>
              {stats && (
                <p className="flex shrink-0 gap-3">
                  <span className="w-[4.5rem] text-right"><span className="font-semibold text-foreground">{megabytes(stats.used)}</span> MB</span>
                  <span className="w-11 text-right"><span className="font-semibold text-foreground">{stats.fps}</span> fps</span>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  )
}
