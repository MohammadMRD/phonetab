import { createSavedStore } from './store'

export const SCREENS = {
  phone: { label: 'Phone', width: 720, height: 1280, dpi: 320 },
  compact: { label: 'Small phone', width: 540, height: 960, dpi: 240 },
  tablet: { label: 'Tablet', width: 1200, height: 1920, dpi: 320 },
} as const
export type ScreenId = keyof typeof SCREENS

/** Android's log priorities, as the runtime counts them: a smaller number says more. */
export const LOG_LEVELS = [
  { value: 2, label: 'Verbose' },
  { value: 3, label: 'Debug' },
  { value: 4, label: 'Info' },
  { value: 5, label: 'Warnings' },
  { value: 6, label: 'Errors' },
] as const

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  screen: ScreenId
  logLevel: number
  volume: number
  muted: boolean
  measures: boolean
  /** let the graphics card draw what apps draw with OpenGL */
  graphics: boolean
  /** apps may use the network, through a relay */
  network: boolean
  /** address of a relay elsewhere; empty: the one beside this page */
  relay: string
  /** where apps are told that the device is, if they may know it: nowhere, where the browser says, or at `spot` */
  place: 'off' | 'here' | 'spot'
  /** latitude and longitude, as somebody has typed them */
  spot: string
  /** the browser shows what apps notify about */
  notify: boolean
  panel: PanelId | null
}
export type PanelId = 'apps' | 'logs' | 'performance' | 'settings' | 'about'

export const settings = createSavedStore<Settings>('phonetab.settings', {
  theme: 'system',
  screen: 'phone',
  logLevel: 4,
  volume: 1,
  muted: false,
  measures: true,
  graphics: true,
  network: true,
  relay: '',
  place: 'off',
  spot: '',
  notify: false,
  panel: 'apps',
})
