import type { ReactNode } from 'react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { current, restart } from '@/device/session'
import { LOG_LEVELS, SCREENS, settings, type ScreenId, type Settings } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { Section } from '../Panel'

function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-[13px] font-medium">{label}</Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function SettingsPanel() {
  const s = useStore(settings)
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
        <Row label="Log" hint="How much the device writes down. More is slower.">
          <Select value={String(s.logLevel)} onValueChange={v => andRestart({ logLevel: +v })}>
            <SelectTrigger size="sm" aria-label="Detail of the log" className="w-[168px]"><SelectValue /></SelectTrigger>
            <SelectContent>{LOG_LEVELS.map(l => <SelectItem key={l.value} value={String(l.value)}>{l.label}</SelectItem>)}</SelectContent>
          </Select>
        </Row>
      </Section>

      <Section title="Sound">
        <Row label="Mute" htmlFor="mute">
          <Switch id="mute" checked={s.muted} onCheckedChange={muted => settings.patch({ muted })} />
        </Row>
        <Row label="Volume">
          <Slider aria-label="Volume" className="w-[168px]" min={0} max={1} step={0.05} disabled={s.muted} value={[s.volume]} onValueChange={([volume]) => settings.patch({ volume })} />
        </Row>
        <p className="mt-1 text-xs text-muted-foreground">A browser lets the device make sound only after you have touched its screen.</p>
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
