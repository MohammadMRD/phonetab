import { useId } from 'react'

/**
 * The last two minutes of one figure, one point a second. The scale starts at zero and its top is written beside it,
 * so that the height of the line means something.
 */
export function Chart({ values, top, color, label }: { values: number[]; top: number; color: string; label: string }) {
  const id = useId()
  const W = 120, H = 36
  const points = values.map((v, i) => `${(W - values.length + i + 1).toFixed(1)},${(H - (Math.min(v, top) / top) * (H - 2) - 1).toFixed(1)}`)
  const line = points.join(' ')
  const [lastX, lastY] = (points.at(-1) ?? '0,0').split(',')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label} className="h-12 w-full overflow-visible">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <line x1="0" x2={W} y1="0.5" y2="0.5" stroke="var(--border)" strokeWidth="1" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
      {values.length > 1 && (
        <>
          <polygon points={`${W - values.length + 1},${H} ${line} ${W},${H}`} fill={`url(#${id})`} />
          <polyline points={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </>
      )}
      {values.length > 0 && <line x1={lastX} x2={lastX} y1={lastY} y2={lastY} stroke={color} strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
    </svg>
  )
}
