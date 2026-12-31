![PhoneTab: Android apps in a browser tab](assets/brand/banner.png)

# PhoneTab

[![Check the page](https://github.com/MohammadMRD/phonetab/actions/workflows/web.yml/badge.svg)](https://github.com/MohammadMRD/phonetab/actions/workflows/web.yml)
[![Build PhoneTab](https://github.com/MohammadMRD/phonetab/actions/workflows/build.yml/badge.svg)](https://github.com/MohammadMRD/phonetab/actions/workflows/build.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2747FF)](LICENSE)
[![Runtime: Tinydroid, noncommercial](https://img.shields.io/badge/runtime-Tinydroid%20%C2%B7%20noncommercial-2747FF)](NOTICE.md)

Android apps in a browser tab. Open the page, wait for the home screen, and open an app or drop an `.apk` on it. The device runs on your own computer as WebAssembly: nothing is installed, no file is uploaded, and there is no server behind it.

PhoneTab is a workspace around [Tinydroid](https://github.com/zhinea/tinydroid), a compatibility layer for Android 11. Tinydroid does the hard part and is used unchanged. PhoneTab builds it, and gives it a page to live in.

![The workspace: the list of apps, the home screen of Android 11 in the device, and its measures](docs/workspace-light.png)

## What you can do with it

| | |
|---|---|
| **Open apps** | Five open-source apps are included. Any single `.apk` can be opened from a file or dropped on the page. It is read on your computer and is not sent anywhere. |
| **Use them** | Click and drag as a finger would, scroll with the wheel, type on your keyboard, with input methods. Back, Home and Recent apps are under the screen. |
| **Keep them** | Installed apps and their data stay in the storage of the browser and are there again after a reload. |
| **Take pictures** | Save the screen as a PNG, copy it to the clipboard, or record it as a video. |
| **See inside** | A log with a filter and levels. Memory, frames and load of the device, one point a second. |
| **Make it yours** | Light and dark, three sizes of screen, sound, and a link that starts with an app: `?app=calculator`. |

![The same workspace in the dark, with an app in front and the figures of the device](docs/workspace-dark.png)

## What does not work

Read this before you expect a phone.

- **Apps have no network.** A web page cannot give them one.
- **It is slow.** All code is interpreted. Small apps are fine; large apps and games are much slower than on a phone, and a first start can take half a minute.
- No web pages inside of apps, no camera, no microphone.
- No services of Google and no Play Store. Apps that need an account with Google do not get far.
- Only single `.apk` files, not `.xapk`, `.apks` or `.apkm`.
- One device at a time. A second tab waits until the first is closed.
- The clock of the device shows UTC, whatever the time zone of the computer is.
- The screen of the device is a picture that the runtime draws, so screen readers cannot read what is on it.

Which apps work is a question for Tinydroid: its [list of tried apps](https://github.com/zhinea/tinydroid/blob/main/docs/apps.md) says more.

## Quick start

You need Node 22, `make`, and the [GitHub CLI](https://cli.github.com), logged in with access to this repository.

    make run

This downloads the runtime of the latest successful build, builds the page around it, and serves it on <http://localhost:8080>. `make run PORT=9000` takes another port.

The page needs a current Chrome, Edge, Firefox or Safari, and has to come from `localhost` or over `https`. Where the browser gives it no disk, as in some private windows, the device works and forgets everything when the tab closes.

## How it is made

```
.github/workflows/build.yml   builds the runtime from a pinned Tinydroid commit   ->  artifact "phonetab-web"
scripts/fetch.sh              downloads that artifact                             ->  dist/
web/                          the page: React, TypeScript, Tailwind, shadcn/ui    ->  web/dist/
                              with the runtime copied in                          ->  web/dist/runtime/
```

**The runtime.** [build.yml](.github/workflows/build.yml) checks out Tinydroid at a pinned commit and follows its own build instructions: the system image is made out of Google's public Android 11 package, the apps in [apps.txt](apps.txt) are fetched from F-Droid and checked against their checksums, and the program is compiled to WebAssembly. Tinydroid builds only on Linux, which is why this happens in GitHub Actions. None of the result is stored in this repository.

**The page.** Tinydroid's device runs in a web worker and talks in messages: touches and keys go in; pictures, sound, a log and figures come out. [web/src/device/](web/src/device) speaks that protocol and nothing else touches it. The rest is an ordinary React app.

| Path | |
|---|---|
| [web/src/device/protocol.ts](web/src/device/protocol.ts) | the messages, and how keys, wheels and text fields become them |
| [web/src/device/device.ts](web/src/device/device.ts) | one run of the device: canvas, worker, input, sound, pictures, and what the page knows about it |
| [web/src/components/](web/src/components) | the stage with the phone, the rail, and the panels |
| [web/mock-runtime/](web/mock-runtime) | a stand-in that speaks the same messages and runs no Android, for development and tests |

## Working on the page

    make dev      # http://localhost:5173
    make check    # lint, types, unit tests and browser tests

`make dev` takes the runtime from `dist/` if `make fetch` has put one there, and the stand-in otherwise. The stand-in is enough for everything but Android itself, and the page says when it is the one that runs. `PHONETAB_RUNTIME=demo make dev` asks for it by name.

The tests run against the stand-in, so they need neither the runtime nor a build of Tinydroid. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## Changing the runtime

**Another version of Tinydroid.**

1. Find the commit of a [release](https://github.com/zhinea/tinydroid/releases): `gh api repos/zhinea/tinydroid/commits/<tag> -q .sha`
2. Set `TINYDROID_REF` in [build.yml](.github/workflows/build.yml) to it, and the tag in the comment beside it.
3. Compare its licence, its `docs/building.md` and its `web/www/device.js` with the old ones. If the messages changed, [protocol.ts](web/src/device/protocol.ts) and the stand-in have to follow.
4. Push. When the build is green, `make run`.

**Other apps.** Edit [apps.txt](apps.txt): a name, the package and version code on F-Droid, and the checksum of the APK. Give it a name and a line of text in [catalog.ts](web/src/lib/catalog.ts).

## Putting it online

[pages.yml](.github/workflows/pages.yml) publishes the page with the runtime on GitHub Pages. It does nothing until you turn it on:

    gh variable set DEPLOY_PAGES --body true
    gh api -X POST repos/{owner}/{repo}/pages -f build_type=workflow

What goes online then contains Tinydroid and parts of Android. Read the next section first.

## Licences

The files in this repository are under the [MIT licence](LICENSE). What the build makes is the work of others:

- **Tinydroid** is under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0). Personal and other noncommercial use is free. **Use by a company needs a paid licence from its authors**, and so does making it part of a product.
- **The parts of Android** come from the Android Open Source Project, mostly under Apache 2.0. The build accepts the [Android SDK License Agreement](https://developer.android.com/studio/terms) on your behalf to fetch them.
- **The included apps** are free software from F-Droid, each under its own licence.

[NOTICE.md](NOTICE.md) lists all of it, and the built page carries the full texts.

Tinydroid refuses to be used for botting, mass account creation and cheating, and PhoneTab changes none of that: one device, and no automation of apps that are not your own.

Android is a trademark of Google LLC. PhoneTab is not affiliated with or endorsed by Google or by the authors of Tinydroid.
