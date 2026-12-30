import { ArrowDownToLine, Copy, Download, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { clearLogs, download, logs, logTick, stamp, type LogLine } from '@/device/device'
import { clock } from '@/lib/format'
import { LOG_LEVELS } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

const SHOWN = 500
const LETTER: Record<number, string> = { 2: 'V', 3: 'D', 4: 'I', 5: 'W', 6: 'E', 7: 'F' }
const asText = (lines: LogLine[]) => lines.map(l => `${clock(l.at)} ${LETTER[l.prio] ?? 'I'} ${l.text}`).join('\n')

export function Logs() {
  const tick = useStore(logTick)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState(2)
  const [following, setFollowing] = useState(true)
  const list = useRef<HTMLDivElement>(null)

  const found = useMemo(() => {
    const q = query.trim().toLowerCase()
    return logs.filter(l => l.prio >= level && (!q || l.text.toLowerCase().includes(q)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `logs` is changed in place; the tick says when
  }, [tick, query, level])
  const shown = found.slice(-SHOWN)

  const newest = shown.at(-1)?.id
  useEffect(() => {
    if (following && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [newest, following])

  const tools = [
    { label: 'Copy what is shown', icon: Copy, run: () => navigator.clipboard.writeText(asText(found)).then(() => toast.success('Log copied'), () => toast.error('The browser did not allow copying')) },
    { label: 'Save as a file', icon: Download, run: () => download(new Blob([asText(found)], { type: 'text/plain' }), `phonetab-${stamp()}.log`) },
    { label: 'Clear the log', icon: Trash2, run: clearLogs },
  ]

  return (
    <>
      <div className="flex shrink-0 items-center gap-1.5 border-b px-3 py-2">
        <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter" aria-label="Filter the log" className="h-8 min-w-0 flex-1" />
        <Select value={String(level)} onValueChange={v => setLevel(+v)}>
          <SelectTrigger size="sm" aria-label="Least important kind to show" className="w-[104px]"><SelectValue /></SelectTrigger>
          <SelectContent>{LOG_LEVELS.map(l => <SelectItem key={l.value} value={String(l.value)}>{l.label}</SelectItem>)}</SelectContent>
        </Select>
        {tools.map(({ label, icon: Icon, run }) => (
          <Tooltip key={label}>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={label} disabled={!found.length} onClick={run}><Icon /></Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        ))}
      </div>

      <div
        ref={list}
        role="log"
        aria-label="Log of the device"
        tabIndex={0}
        onScroll={e => { const el = e.currentTarget; setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24) }}
        className="min-h-0 flex-1 overflow-y-auto py-1 font-mono text-[12px] leading-[1.5] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {shown.length === 0 && (
          <p className="px-4 py-6 font-sans text-[13px] text-muted-foreground">
            {logs.length ? 'No line matches the filter.' : 'Nothing has been written yet. The device writes here while it starts and while apps run.'}
          </p>
        )}
        {found.length > SHOWN && <p className="px-3 pb-1 font-sans text-[11px] text-muted-foreground">The latest {SHOWN} of {found.length} lines. Save the log to read them all.</p>}
        {shown.map(l => (
          <div key={l.id} className={cn('flex gap-2 px-3', l.prio === 5 && 'bg-waiting/10 text-waiting-foreground', l.prio >= 6 && 'bg-destructive/10 text-destructive')}>
            <span className={cn('shrink-0 text-muted-foreground', l.prio >= 5 && 'text-current')}>{clock(l.at).slice(0, 8)}</span>
            <span className="w-2 shrink-0 font-semibold">{LETTER[l.prio] ?? 'I'}</span>
            <span className="min-w-0 break-words whitespace-pre-wrap">{l.text}</span>
          </div>
        ))}
      </div>

      {!following && (
        <div className="shrink-0 border-t px-3 py-2">
          <Button variant="outline" size="sm" className="w-full" onClick={() => setFollowing(true)}>
            <ArrowDownToLine data-icon="inline-start" />
            Follow the newest lines
          </Button>
        </div>
      )}
    </>
  )
}
