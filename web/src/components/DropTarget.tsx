import { FileDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { current } from '@/device/session'

/** An APK can be dropped anywhere on the page. While one is held over it, the page says what will happen. */
export function DropTarget() {
  const [over, setOver] = useState(false)
  useEffect(() => {
    let depth = 0
    const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => { if (files(e)) { depth++; setOver(true) } }
    const leave = () => { if (--depth <= 0) { depth = 0; setOver(false) } }
    const hold = (e: DragEvent) => { if (files(e)) e.preventDefault() }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      depth = 0
      setOver(false)
      current.get()?.install(e.dataTransfer?.files[0])
    }
    addEventListener('dragenter', enter)
    addEventListener('dragleave', leave)
    addEventListener('dragover', hold)
    addEventListener('drop', drop)
    return () => {
      removeEventListener('dragenter', enter)
      removeEventListener('dragleave', leave)
      removeEventListener('dragover', hold)
      removeEventListener('drop', drop)
    }
  }, [])
  if (!over) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-background/85 p-6">
      <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border-2 border-dashed border-primary px-10 py-12 text-center">
        <FileDown className="size-7 text-primary" aria-hidden />
        <p className="text-base font-semibold">Drop the APK to install it</p>
        <p className="text-muted-foreground">The file is read on this computer and is not sent anywhere.</p>
      </div>
    </div>
  )
}
