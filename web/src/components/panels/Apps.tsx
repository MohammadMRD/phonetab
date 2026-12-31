import { Upload } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { deviceState, MICROG } from '@/device/device'
import { current } from '@/device/session'
import { appInfo } from '@/lib/catalog'
import { size } from '@/lib/format'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { Section } from '../Panel'

export function AppIcon({ path, className }: { path: string; className?: string }) {
  const { name, icon } = appInfo(path)
  if (icon) return <img src={icon} alt="" className={cn('size-9 shrink-0 rounded-[22%] bg-white ring-1 ring-border', className)} />
  return (
    <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-[22%] bg-accent text-[15px] font-semibold text-accent-foreground', className)}>
      {name[0]?.toUpperCase()}
    </span>
  )
}

function AppRow({ path, detail }: { path: string; detail?: string }) {
  const front = useStore(deviceState, s => s.app === path && s.phase !== 'loading')
  const busy = useStore(deviceState, s => s.phase === 'loading' || s.phase === 'taken' || s.phase === 'failed')
  const waits = useStore(deviceState, s => s.aside.find(a => a.path === path))
  const { name, summary } = appInfo(path)
  return (
    <li>
      <button
        type="button"
        aria-disabled={busy || undefined}
        aria-current={front || undefined}
        onClick={() => { if (busy) return; current.get()?.open(path); current.get()?.focus() }}
        className={cn(
          '-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:hover:bg-transparent',
          front && 'bg-accent hover:bg-accent',
        )}
      >
        <AppIcon path={path} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{name}</span>
          <span className="line-clamp-2 text-muted-foreground">{summary}</span>
        </span>
        <span className="shrink-0 text-[11px] text-muted-foreground">{front ? <span className="font-semibold text-accent-foreground">In front</span> : busy ? 'after the start' : waits ? <span className="font-semibold text-foreground">{waits.works ? 'Goes on' : 'Waits'}</span> : detail}</span>
      </button>
    </li>
  )
}

export function Apps() {
  const bundled = useStore(deviceState, s => s.bundled)
  const installed = useStore(deviceState, s => s.installed).filter(path => !MICROG.some(m => m.path === path))
  const persistent = useStore(deviceState, s => s.persistent)
  const picker = useRef<HTMLInputElement>(null)

  // an app in the device can ask for a file as well
  useEffect(() => {
    const pick = () => picker.current?.click()
    document.addEventListener('phonetab:pick', pick)
    return () => document.removeEventListener('phonetab:pick', pick)
  }, [])

  return (
    <div className="overflow-y-auto">
      <div className="border-b px-4 py-4">
        <Button className="w-full" size="lg" onClick={() => picker.current?.click()}>
          <Upload data-icon="inline-start" />
          Open an app or a file
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-label="App or file"
          onChange={e => { current.get()?.take(e.target.files); e.target.value = '' }}
        />
        <p className="mt-2.5 text-muted-foreground">Or drop it anywhere on this page. Apps (.apk, .xapk, .apks, .apkm) are installed, other files go to the downloads of the device. Nothing is sent anywhere.</p>
      </div>

      <Section title="Included">
        {bundled.length ? (
          <ul>{bundled.map(a => <AppRow key={a.path} path={a.path} detail={size(a.size)} />)}</ul>
        ) : (
          <p className="text-muted-foreground">This build comes without apps. Open one of your own.</p>
        )}
      </Section>

      <Section title="Your files">
        {installed.length ? (
          <ul>{installed.map(path => <AppRow key={path} path={path} />)}</ul>
        ) : (
          <p className="text-muted-foreground">
            Apps that you install appear here and on the home screen of the device.
            {persistent === false ? ' This browser gave the device no disk, so they are gone when the tab closes.' : ' They stay in the storage of this browser.'}
          </p>
        )}
      </Section>
    </div>
  )
}
