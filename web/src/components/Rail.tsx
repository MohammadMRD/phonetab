import { Activity, Info, LayoutGrid, ScrollText, Settings2, type LucideIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { deviceState } from '@/device/device'
import { settings, type PanelId } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

const PLACES: { id: PanelId; label: string; icon: LucideIcon }[] = [
  { id: 'apps', label: 'Apps', icon: LayoutGrid },
  { id: 'logs', label: 'Log', icon: ScrollText },
  { id: 'performance', label: 'Performance', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings2 },
  { id: 'about', label: 'About', icon: Info },
]

export function Rail() {
  const open = useStore(settings, s => s.panel)
  const unseen = useStore(deviceState, s => s.unseen)
  return (
    <nav aria-label="Workspace" className="flex shrink-0 items-center bg-rail text-rail-foreground z-[60] max-md:h-14 max-md:justify-around max-md:px-1 md:w-14 md:flex-col md:gap-1 md:py-3">
      <img src="brand/icon-192.png" alt="PhoneTab" width={36} height={36} className="mb-3 rounded-lg max-md:hidden" />
      {PLACES.map(({ id, label, icon: Icon }) => {
        const active = open === id
        const marked = id === 'logs' && unseen > 0 && !active
        return (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={marked ? `${label}, ${unseen} new ${unseen === 1 ? 'crash' : 'crashes'}` : label}
                aria-pressed={active}
                onClick={() => settings.patch({ panel: active ? null : id })}
                className={cn(
                  'relative grid size-10 place-items-center rounded-lg outline-none max-md:h-12 max-md:w-16 max-md:content-center max-md:gap-0.5 transition-colors duration-150 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70',
                  active && 'bg-rail-active text-white hover:bg-rail-active',
                  id === 'about' && 'md:mt-auto',
                )}
              >
                <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                <span className="text-[11px] leading-none md:hidden">{label}</span>
                {marked && <span className="absolute top-2 right-2 max-md:right-5 size-2 rounded-full bg-[oklch(0.7_0.19_25)] ring-2 ring-rail" />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-md:hidden">{label}</TooltipContent>
          </Tooltip>
        )
      })}
    </nav>
  )
}
