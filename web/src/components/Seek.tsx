import { Bluetooth } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { deviceState } from '@/device/device'
import { current } from '@/device/session'
import { useStore } from '@/lib/store'

/** A browser shows what Bluetooth devices are around only to a person who has asked for it. */
export function Seek() {
  const seeking = useStore(deviceState, s => s.seeking)
  if (!seeking) return null
  return (
    <section aria-label="Bluetooth" className="absolute top-4 right-4 z-10 w-[216px] rounded-lg border bg-background p-3 max-sm:top-2 max-sm:right-2">
      <h2 className="mb-1 font-semibold">The app looks for a Bluetooth device</h2>
      <p className="mb-2.5 text-muted-foreground">It gets to know only the one that you choose.</p>
      <div className="flex gap-1.5">
        <Button size="sm" className="flex-1" onClick={() => void current.get()?.chooseBluetooth()}><Bluetooth data-icon="inline-start" />Choose</Button>
        <Button size="sm" variant="outline" onClick={() => current.get()?.chooseNoBluetooth()}>Not now</Button>
      </div>
    </section>
  )
}
