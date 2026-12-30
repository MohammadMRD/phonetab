import { useEffect, useRef, useState } from 'react'
import { DropTarget } from '@/components/DropTarget'
import { Panel } from '@/components/Panel'
import { Rail } from '@/components/Rail'
import { Stage } from '@/components/Stage'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { current, run, startDevice } from '@/device/session'
import { settings } from '@/lib/settings'
import { useStore } from '@/lib/store'

function useTheme() {
  const theme = useStore(settings, s => s.theme)
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const on = theme === 'dark' || (theme === 'system' && system.matches)
      document.documentElement.classList.toggle('dark', on)
      setDark(on)
    }
    apply()
    system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [theme])
  return dark
}

export default function App() {
  const dark = useTheme()
  const glass = useRef<HTMLDivElement>(null)
  const turn = useStore(run)
  const volume = useStore(settings, s => (s.muted ? 0 : s.volume))
  const device = useStore(current)

  useEffect(() => startDevice(glass.current!), [turn])
  useEffect(() => device?.setVolume(volume), [device, volume])

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-dvh flex-col-reverse overflow-hidden md:flex-row">
        <Rail />
        <Panel />
        <Stage glass={glass} />
      </div>
      <DropTarget />
      <Toaster theme={dark ? 'dark' : 'light'} position="bottom-right" />
    </TooltipProvider>
  )
}
