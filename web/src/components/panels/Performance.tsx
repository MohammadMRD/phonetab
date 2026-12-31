import type { ReactNode } from 'react'
import { deviceState, history, statTick } from '@/device/device'
import { count, megabytes, scaleTop, seconds, size } from '@/lib/format'
import { useStore } from '@/lib/store'
import { Chart } from '../Chart'
import { Section } from '../Panel'

function Reading({ title, value, unit, top, children }: { title: string; value: string; unit: string; top: string; children: ReactNode }) {
  const edge = 'text-[11px] leading-none text-muted-foreground'
  return (
    <div className="border-b px-4 pt-4 pb-3">
      <div className="flex items-baseline justify-between">
        <h3 className="font-medium">{title}</h3>
        <p><span className="text-[15px] font-semibold">{value}</span> <span className="text-muted-foreground">{unit}</span></p>
      </div>
      <div className="mt-2 flex gap-2">
        <div className="min-w-0 flex-1">
          {children}
          <div className={`mt-1.5 flex justify-between ${edge}`}><span>2 min ago</span><span>now</span></div>
        </div>
        <div className={`flex h-12 w-9 shrink-0 flex-col justify-between text-right ${edge}`}>
          <span>{top}</span>
          <span>0</span>
        </div>
      </div>
    </div>
  )
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex justify-between gap-4 border-b border-dashed py-1.5 last:border-b-0">
    <dt className="text-muted-foreground">{name}</dt>
    <dd className="text-right font-medium">{children}</dd>
  </div>
)

export function Performance() {
  useStore(statTick)
  const stats = useStore(deviceState, s => s.stats)
  const bootMs = useStore(deviceState, s => s.bootMs)
  const persistent = useStore(deviceState, s => s.persistent)

  if (!stats)
    return <p className="px-4 py-6 text-muted-foreground">The figures come once a second while the device runs. It has not started yet.</p>

  const memoryTop = scaleTop(history.memory, [50, 100, 200, 300, 400, 600, 1000, 2000])
  const framesTop = scaleTop(history.frames, [30, 60, 120])
  const rate = history.insns.at(-1) ?? 0

  return (
    <div className="overflow-y-auto">
      <Reading title="Memory" value={megabytes(stats.used)} unit="MB" top={String(memoryTop)}>
        <Chart values={history.memory} top={memoryTop} color="var(--series-memory)" label={`Memory over the last two minutes, now ${megabytes(stats.used)} megabytes`} />
      </Reading>
      <Reading title="Frames" value={String(stats.fps)} unit={stats.fps ? 'per second' : 'per second, nothing moves'} top={String(framesTop)}>
        <Chart values={history.frames} top={framesTop} color="var(--series-frames)" label={`Frames per second over the last two minutes, now ${stats.fps}`} />
      </Reading>
      <Reading title="Busy" value={String(Math.round(history.busy.at(-1) ?? 0))} unit="% of the time" top="100">
        <Chart values={history.busy} top={100} color="var(--series-busy)" label={`Share of time the device was computing, now ${Math.round(history.busy.at(-1) ?? 0)} percent`} />
      </Reading>

      <Section title="Memory in detail">
        <dl>
          <Fact name="Java heap">{megabytes(stats.heap)} MB</Fact>
          <Fact name="Mapped">{megabytes(stats.mapped)} MB</Fact>
          <Fact name="Taken from the browser">{megabytes(stats.linear)} MB</Fact>
        </dl>
        <p className="mt-2 text-muted-foreground">A browser gives memory back only when an app is closed, so the last figure is higher than what is in use.</p>
      </Section>

      <Section title="Machine">
        <dl>
          <Fact name="Classes loaded">{count(stats.classes)}</Fact>
          <Fact name="Threads">{stats.threads}</Fact>
          <Fact name="Instructions">{rate >= 1e6 ? `${count(rate / 1e6)} million a second` : rate ? `${count(rate)} a second` : 'none'}</Fact>
          {bootMs !== null && <Fact name="Last start">{seconds(bootMs)}</Fact>}
        </dl>
      </Section>

      <Section title="Storage">
        <dl>
          <Fact name="Data of apps">{size(stats.stored)}</Fact>
          <Fact name="Kept after the tab closes">{persistent ? 'Yes' : 'No, this browser gave no disk'}</Fact>
        </dl>
      </Section>
    </div>
  )
}
