import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { deviceState, MICROG } from '@/device/device'
import { current, restart } from '@/device/session'
import { parseSpot } from '@/lib/format'
import { LOG_LEVELS, SCREENS, settings, type ScreenId, type Settings } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { Section } from '../Panel'

function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="py-2">
      <div className="flex min-h-7 items-center justify-between gap-4">
        <Label htmlFor={htmlFor} className="text-[13px] font-medium">{label}</Label>
        <div className="shrink-0">{children}</div>
      </div>
      {hint && <p className="mt-1 text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function SettingsPanel() {
  const s = useStore(settings)
  const { online, installed } = useStore(deviceState)
  const [fetching, setFetching] = useState(false)
  const microg = (on: boolean) => {
    setFetching(on)
    current.get()?.microg(on)
      .catch(() => toast.error('microG could not be loaded', { description: 'This copy of PhoneTab may not include it.' }))
      .finally(() => setFetching(false))
  }
  const notify = async (on: boolean) => {
    if (on && (!('Notification' in window) || await Notification.requestPermission() !== 'granted')) {
      toast.error('The browser does not let this page notify you', { description: 'Allow notifications for this site, then switch this on again.' })
      on = false
    }
    settings.patch({ notify: on })
  }
  /** these are read when the device starts, so it starts again */
  const andRestart = (part: Partial<Settings>) => { settings.patch(part); restart() }

  return (
    <div className="overflow-y-auto">
      <Section title="Appearance">
        <Row label="Theme">
          <ToggleGroup type="single" variant="outline" size="sm" value={s.theme} onValueChange={v => v && settings.patch({ theme: v as Settings['theme'] })}>
            {(['system', 'light', 'dark'] as const).map(t => (
              <ToggleGroupItem key={t} value={t} className="px-2.5 capitalize data-[state=on]:bg-accent data-[state=on]:text-accent-foreground">{t}</ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Row>
        <Row label="Measures" hint="The size of the screen, drawn beside the device" htmlFor="measures">
          <Switch id="measures" checked={s.measures} onCheckedChange={measures => settings.patch({ measures })} />
        </Row>
      </Section>

      <Section title="Device">
        <Row label="Screen" hint="The app in front is closed when this changes">
          <Select value={s.screen} onValueChange={v => andRestart({ screen: v as ScreenId })}>
            <SelectTrigger size="sm" aria-label="Screen" className="w-[168px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(SCREENS).map(([id, screen]) => (
                <SelectItem key={id} value={id}>{screen.label} <span className="text-muted-foreground">{screen.width} × {screen.height}</span></SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row label="Draw on the graphics card" hint="Much faster in games. Turn it off if an app looks wrong." htmlFor="graphics">
          <Switch id="graphics" checked={s.graphics} onCheckedChange={graphics => andRestart({ graphics })} />
        </Row>
        <Row label="Log" hint="How much the device writes down. More is slower.">
          <Select value={String(s.logLevel)} onValueChange={v => andRestart({ logLevel: +v })}>
            <SelectTrigger size="sm" aria-label="Detail of the log" className="w-[168px]"><SelectValue /></SelectTrigger>
            <SelectContent>{LOG_LEVELS.map(l => <SelectItem key={l.value} value={String(l.value)}>{l.label}</SelectItem>)}</SelectContent>
          </Select>
        </Row>
      </Section>

      <Section title="Network">
        <Row label="Let apps use the network" hint={!s.network ? undefined : online ? 'Connected through the relay' : online === false ? 'There is no relay here, so apps are offline' : undefined} htmlFor="network">
          <Switch id="network" checked={s.network} onCheckedChange={network => andRestart({ network })} />
        </Row>
        {s.network && (
          <form onSubmit={e => { e.preventDefault(); andRestart({ relay: String(new FormData(e.currentTarget).get('relay')).trim() }) }}>
            <Row label="Relay" hint="A page cannot open connections itself. Leave this empty to use the server that this page comes from." htmlFor="relay">
              <div className="flex gap-1.5">
                <Input id="relay" name="relay" key={s.relay} defaultValue={s.relay} type="url" pattern="wss?://.*" placeholder="wss://" className="h-7 w-[132px]" />
                <Button type="submit" size="sm" variant="outline">Use</Button>
              </div>
            </Row>
          </form>
        )}
      </Section>

      <Section title="Location">
        <Row label="Apps are told" hint="Only apps that you allow to know it hear anything.">
          <Select value={s.place} onValueChange={v => settings.patch({ place: v as Settings['place'] })}>
            <SelectTrigger size="sm" aria-label="Location" className="w-[168px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="off">Nothing</SelectItem>
              <SelectItem value="here">Where you are</SelectItem>
              <SelectItem value="spot">A place you type</SelectItem>
            </SelectContent>
          </Select>
        </Row>
        {s.place === 'spot' && (
          <Row label="Place" hint={s.spot && !parseSpot(s.spot) ? 'This is no latitude and longitude, such as 48.8584, 2.2945' : 'Latitude and longitude, as maps let you copy them'} htmlFor="spot">
            <Input id="spot" value={s.spot} onChange={e => settings.patch({ spot: e.target.value })} aria-invalid={!!s.spot && !parseSpot(s.spot)} placeholder="48.8584, 2.2945" className="h-7 w-[168px]" />
          </Row>
        )}
      </Section>

      <Section title="Notifications">
        <Row label="Show them on this computer" hint="While you look at something else. Only the app in front can notify you." htmlFor="notify">
          <Switch id="notify" checked={s.notify} onCheckedChange={on => void notify(on)} />
        </Row>
      </Section>

      <Section title="Google services">
        <Row label="Stand-in for Google (microG)" hint={fetching ? 'Loading 28 MB' : 'Free software that some apps accept in place of Google Play Services. 28 MB. The app in front is closed.'} htmlFor="microg">
          <Switch id="microg" disabled={fetching} checked={fetching || installed.includes(MICROG[0].path)} onCheckedChange={microg} />
        </Row>
        <p className="mt-1 text-muted-foreground">Apps are shown Google's signature for it, because they insist on that. When an app asks for push messages, this device registers with Google, without an account. Purchases, licences and device checks do not work.</p>
      </Section>

      <Section title="Sound">
        <Row label="Mute" htmlFor="mute">
          <Switch id="mute" checked={s.muted} onCheckedChange={muted => settings.patch({ muted })} />
        </Row>
        <Row label="Volume">
          <Slider aria-label="Volume" className="w-[168px]" min={0} max={1} step={0.05} disabled={s.muted} value={[s.volume]} onValueChange={([volume]) => settings.patch({ volume })} />
        </Row>
        <p className="mt-1 text-muted-foreground">A browser lets the device make sound only after you have touched its screen.</p>
      </Section>

      <Section title="Data">
        <p className="mb-3 text-muted-foreground">Installed apps and everything they saved are kept in this browser, for this site only.</p>
        <AlertDialog>
          <AlertDialogTrigger asChild><Button variant="destructive">Delete all data of the device</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete all data of the device?</AlertDialogTitle>
              <AlertDialogDescription>The apps you installed and everything that apps saved will be gone from this browser. The device then starts as new. This cannot be undone.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep the data</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => current.get()?.wipe()}>Delete everything</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Section>
    </div>
  )
}
