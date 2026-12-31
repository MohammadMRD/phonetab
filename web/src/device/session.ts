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
  return () => {
    current.set(null)
    device.dispose()
  }
}
