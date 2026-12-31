import { toast } from 'sonner'
import { parseSpot } from '@/lib/format'
import { settings, SCREENS } from '@/lib/settings'
import { createStore } from '@/lib/store'
import { Device } from './device'

/** The device that is running, or null between two of them. */
export const current = createStore<Device | null>(null)
/** Counts up when the device has to start anew, with another screen for example. */
export const run = createStore(0)

export const restart = () => run.set(n => n + 1)

export function startDevice(glass: HTMLElement) {
  const query = new URLSearchParams(location.search)
  const { screen, logLevel, volume, muted, graphics, network, relay } = settings.get()
  const device = new Device(glass, { ...SCREENS[screen], level: logLevel, graphics, network, relay, forget: query.has('forget'), open: query.get('app') ?? undefined })
  device.setVolume(muted ? 0 : volume)
  current.set(device)
  const leave = follow(device)
  return () => {
    leave()
    current.set(null)
    device.dispose()
  }
}

/** Keep the device informed of where it is, as the settings say. The browser asks before it tells a page. */
function follow(device: Device) {
  let watch = 0, was = ''
  const stop = () => { if (watch) navigator.geolocation.clearWatch(watch); watch = 0 }
  const look = () => {
    const { place, spot } = settings.get()
    if (place + spot === was) return
    was = place + spot
    stop()
    const at = place === 'spot' ? parseSpot(spot) : null
    device.locate(at && [...at, 5])
    if (place === 'here') watch = navigator.geolocation.watchPosition(
      p => device.locate([p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy)]),
      e => { if (e.code === e.PERMISSION_DENIED) { settings.patch({ place: 'off' }); toast.error('The browser does not tell where you are', { description: 'Allow it for this site, or type a place instead.' }) } },
      { enableHighAccuracy: true },
    )
  }
  look()
  const leave = settings.subscribe(look)
  return () => { leave(); stop() }
}
