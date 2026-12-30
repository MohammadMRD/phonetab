import { X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { deviceState } from '@/device/device'
import { settings, type PanelId } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { About } from './panels/About'
import { Apps } from './panels/Apps'
import { Logs } from './panels/Logs'
import { Performance } from './panels/Performance'
import { SettingsPanel } from './panels/Settings'

const PANELS: Record<PanelId, { title: string; about: string; body: () => ReactNode }> = {
  apps: { title: 'Apps', about: 'Open an app or install one from a file', body: Apps },
  logs: { title: 'Log', about: 'What the device and its apps write down', body: Logs },
  performance: { title: 'Performance', about: 'Memory, frames and load of the device', body: Performance },
  settings: { title: 'Settings', about: 'Appearance, screen, sound and data', body: SettingsPanel },
  about: { title: 'About', about: 'What works, what does not, and the licences', body: About },
}

function useWide() {
  const query = '(min-width: 768px)'
  const [wide, setWide] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const heard = () => setWide(media.matches)
    media.addEventListener('change', heard)
    return () => media.removeEventListener('change', heard)
  }, [])
  return wide
}

export function Panel() {
  const id = useStore(settings, s => s.panel)
  const wide = useWide()
  // an error is seen once the log is open
  useEffect(() => {
    if (id === 'logs') return deviceState.subscribe(() => deviceState.get().unseen && deviceState.patch({ unseen: 0 }))
  }, [id])
  useEffect(() => {
    if (id === 'logs') deviceState.patch({ unseen: 0 })
  }, [id])

  const panel = id && PANELS[id]
  const close = () => settings.patch({ panel: null })

  if (!wide)
    return (
      <Drawer open={!!panel} onOpenChange={open => !open && close()} modal={false}>
        <DrawerContent className="h-[min(72dvh,calc(100dvh-7rem))] data-[vaul-drawer-direction=bottom]:bottom-14 shadow-[0_-12px_32px_-16px_rgb(11_16_32/0.45)]">
          {panel && (
            <>
              <div className="flex items-center justify-between pt-1 pr-2 pb-2 pl-4">
                <DrawerTitle className="text-[15px] font-semibold">{panel.title}</DrawerTitle>
                <Button variant="ghost" size="icon" aria-label={`Close ${panel.title}`} onClick={close}><X /></Button>
                <DrawerDescription className="sr-only">{panel.about}</DrawerDescription>
              </div>
              <div className="flex min-h-0 flex-1 flex-col border-t">
                <panel.body />
              </div>
            </>
          )}
        </DrawerContent>
      </Drawer>
    )

  if (!panel) return null
  return (
    <aside aria-label={panel.title} className={cn('flex shrink-0 flex-col border-r bg-background', id === 'logs' ? 'w-[min(480px,42vw)]' : 'w-[360px]')}>
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-2 pl-4">
        <h2 className="text-[15px] font-semibold">{panel.title}</h2>
        <Button variant="ghost" size="icon-sm" aria-label={`Close ${panel.title}`} onClick={close}>
          <X />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        <panel.body />
      </div>
    </aside>
  )
}

/** A titled group inside a panel. Groups are parted by a rule, not by boxes. */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b px-4 pt-5 pb-4 last:border-b-0">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}
