import type { ReactNode } from 'react'
import { deviceState } from '@/device/device'
import { useStore } from '@/lib/store'
import { Section } from '../Panel'

const A = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener" className="font-medium text-primary underline decoration-primary/40 hover:decoration-primary dark:text-accent-foreground">{children}</a>
)

export function About() {
  const demo = useStore(deviceState, s => s.demo)
  return (
    <div className="overflow-y-auto">
      <div className="border-b px-4 py-4">
        <p>
          PhoneTab runs Android apps in this tab. The device is <A href="https://github.com/zhinea/tinydroid">Tinydroid</A>, a compatibility layer for Android 11 that is compiled to WebAssembly. It is not a video: the apps run on this computer.
        </p>
        {demo && <p className="mt-3 rounded-md bg-waiting/15 px-3 py-2 text-waiting-foreground">This page runs a stand-in, not Tinydroid. It shows how the workspace behaves and runs no app.</p>}
      </div>

      <Section title="What does not work">
        <ul className="list-disc space-y-1.5 pl-4 marker:text-muted-foreground">
          <li>Apps reach the network only through a relay, because a web page cannot open connections itself. Settings shows if there is one.</li>
          <li>Web pages inside of apps need the local server of PhoneTab, and Chrome on that computer.</li>
          <li>Apps can record sound and films, except those that do it in native code. Films need a browser that can encode H.264.</li>
          <li>All of an app shares one processor, where a phone has eight, so heavy ones are slower. The first start of a large app can take half a minute.</li>
          <li>No Play Store. microG, under Settings, stands in for the services of Google in some apps.</li>
          <li>Bluetooth only in Chrome and Edge, and only with devices of Bluetooth Low Energy.</li>
          <li>One app is on the screen at a time. Of those that you left, only what plays, loads or shows a notification for its work goes on.</li>
          <li>One device runs at a time. A second tab waits for the first to close.</li>
        </ul>
      </Section>

      <Section title="Using it">
        <ul className="list-disc space-y-1.5 pl-4 marker:text-muted-foreground">
          <li>Click and drag as a finger would. The wheel scrolls.</li>
          <li>Zoom with two fingers on a touchpad or a touch screen, or with the wheel while you hold Ctrl or Cmd.</li>
          <li>A right click, or Esc, goes back.</li>
          <li>Type on the keyboard of the computer. Pasting works while the screen has the focus.</li>
          <li>Add <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">?app=calculator</code> to the address to start with an included app.</li>
        </ul>
        <p className="mt-2 text-muted-foreground">The screen of the device is one picture that the runtime draws. Screen readers cannot read what is on it.</p>
      </Section>

      <Section title="Licences">
        <p>
          PhoneTab is under the MIT licence. Tinydroid is free for noncommercial use under the <A href="runtime/LICENSE.txt">PolyForm Noncommercial License</A>; use by a company needs a licence from its authors.
        </p>
        <p className="mt-2">
          The parts of Android come from the Android Open Source Project. Everything in the device is listed in <A href="runtime/NOTICE.txt">NOTICE.txt</A> and <A href="runtime/NOTICE-android.txt">NOTICE-android.txt</A>. Some classes are from OpenJDK, under the GPL 2 with the Classpath Exception: <A href="runtime/openjdk-classes-src.tar.gz">their source code</A>.
        </p>
        <p className="mt-2 text-muted-foreground">Android is a trademark of Google LLC. PhoneTab is not affiliated with or endorsed by Google or by the authors of Tinydroid.</p>
      </Section>

      <Section title="Source">
        <p><A href="https://github.com/MohammadMRD/phonetab">github.com/MohammadMRD/phonetab</A></p>
      </Section>
    </div>
  )
}
