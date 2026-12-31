const one = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
const whole = new Intl.NumberFormat('en', { maximumFractionDigits: 0 })

export const megabytes = (bytes: number) => (bytes >= 100 * 1048576 ? whole : one).format(bytes / 1048576)
export const megabytesOfDownload = (bytes: number) => one.format(bytes / 1e6)
export const count = (n: number) => whole.format(n)

export function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${whole.format(bytes / 1024)} KB`
  return `${megabytes(bytes)} MB`
}

/** "calculator" out of "/data/app/calculator.apk" */
export const appId = (path: string) => path.replace(/.*\//, '').replace(/\.apk$/i, '')

export function seconds(ms: number) {
  return ms < 10000 ? `${one.format(ms / 1000)} s` : `${whole.format(ms / 1000)} s`
}

export function clock(at: number) {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

/** The next round number above the largest value, so that the scale does not jump with every point. */
export function scaleTop(values: number[], steps: number[]) {
  const max = Math.max(0, ...values)
  return steps.find(s => s >= max) ?? steps[steps.length - 1]
}

/** Latitude and longitude as maps give them to copy, "35.6892, 51.3890"; null if they are none */
export function parseSpot(text: string): [number, number] | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text)
  return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? [+m[1], +m[2]] : null
}
