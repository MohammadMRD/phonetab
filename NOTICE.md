# PhoneTab notices

The MIT licence in [LICENSE](LICENSE) covers only the files in this repository: the page in `web/`, the workflows, the scripts and the documentation.
The runtime that the workflow builds and the page runs is the work of others, under their own terms. None of it is stored in this repository.

| Part | Licence | Text beside the built page |
|---|---|---|
| [Tinydroid](https://github.com/zhinea/tinydroid) | [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) | `runtime/LICENSE.txt` |
| Libraries and fonts in Tinydroid, and the bundled apps with the address of their source code | see the text | `runtime/NOTICE.txt` |
| Parts of Android 11 (AOSP) | mostly Apache 2.0, others in the text | `runtime/NOTICE-android.txt` |
| Classes from OpenJDK | GPL 2 with the Classpath Exception | source: `runtime/openjdk-classes-src.tar.gz` |

If it is there, `runtime/microg/` has [microG](https://github.com/microg/GmsCore) v0.3.19.252432 (Apache License 2.0), without its native libraries, maps and models; `scripts/microg.sh` says what is left out.

Keep these files together with every copy of the runtime.

The program is a changed version of Tinydroid. The changes are in [runtime/](runtime), and are under Tinydroid's licence where they become part of it.

> Required Notice: Copyright The Tinydroid Authors (https://github.com/zhinea/tinydroid)
>
> Required Notice: Tinydroid is free for noncommercial use. Business use needs a paid license: fadla@biome.id

The build accepts the [Android SDK License Agreement](https://developer.android.com/studio/terms) on your behalf (`tools/dev/setup.sh -y`). Read it before you run the workflow.

Android is a trademark of Google LLC. PhoneTab is not affiliated with or endorsed by Google or the Tinydroid authors.

## In the page itself

These are stored in this repository or become part of the built page.

| Part | Licence |
|---|---|
| Icons of the included apps in `web/public/app-icons/`: [OpenCalc](https://f-droid.org/packages/com.darkempire78.opencalculator/) (GPL 3.0), [2048](https://f-droid.org/packages/org.andstatus.game2048/) (Apache 2.0), [Notally](https://f-droid.org/packages/com.omgodse.notally/) (GPL 3.0), [Pocket Paint](https://f-droid.org/packages/org.catrobat.paintroid/) (AGPL 3.0), [Puzzles](https://github.com/chrisboyle/sgtpuzzles) (MIT) | those of the apps, taken from their pages on F-Droid, and for Puzzles from its repository, and scaled down |
| [Archivo](https://github.com/Omnibus-Type/Archivo), the typeface | SIL Open Font License 1.1 |
| [React](https://react.dev), [Radix UI](https://www.radix-ui.com), [shadcn/ui](https://ui.shadcn.com), [Tailwind CSS](https://tailwindcss.com), [Sonner](https://sonner.emilkowal.ski), [Vaul](https://vaul.emilkowal.ski) | MIT |
| [Lucide](https://lucide.dev), the icons of the page | ISC |
