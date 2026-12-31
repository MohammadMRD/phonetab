![PhoneTab: Android apps in a browser tab](web/public/brand/social-card.png)

# PhoneTab

[![Check the page](https://github.com/MohammadMRD/phonetab/actions/workflows/web.yml/badge.svg)](https://github.com/MohammadMRD/phonetab/actions/workflows/web.yml)
[![Build PhoneTab](https://github.com/MohammadMRD/phonetab/actions/workflows/build.yml/badge.svg)](https://github.com/MohammadMRD/phonetab/actions/workflows/build.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2747FF)](LICENSE)
[![Runtime: Tinydroid, noncommercial](https://img.shields.io/badge/runtime-Tinydroid%20%C2%B7%20noncommercial-2747FF)](NOTICE.md)

**[Open it](https://mohammadmrd.github.io/phonetab/)** · about 46 MB on the first visit. Apps are offline there; [run it yourself](#quick-start) for the network.

Android apps in a browser tab. Open the page, wait for the home screen, and open an app or drop one on it. The device runs on your own computer as WebAssembly: nothing is installed and no file is uploaded.

PhoneTab is a workspace around [Tinydroid](https://github.com/zhinea/tinydroid), a compatibility layer for Android 11. Tinydroid does the hard part. PhoneTab gives it a page to live in, and adds to its browser version:

- **Speed.** The code of apps, Java and Kotlin as well as native ARM64, is translated into WebAssembly while it runs, and the graphics card draws what apps draw with OpenGL. The included 2048 went from 8 to 60 frames a second on an M1 Pro.
- **The network**, through a small relay.
- **Web pages inside of apps**, shown by the Chrome of your computer.
- **microG** as a switch, for apps that ask for Google Play Services.
- **What a phone has around it**: files, the clipboard, notifications, the microphone, the camera, a place, motion, controllers and Bluetooth, each through what the browser offers.
- **Several apps** at once: they wait in memory, or go on behind the one in front.

Most of them have conditions: see [what does not work](#what-does-not-work).

![The workspace: the list of apps, the home screen of Android 11 in the device, and its measures](docs/workspace-light.png)

## What you can do with it

| | |
|---|---|
| **Open apps** | Five open-source apps are included. Any `.apk` can be opened from a file or dropped on the page, and so can apps in several parts: `.xapk`, `.apks` and `.apkm`. Nothing is sent anywhere. |
| **Use them** | Click and drag as a finger would, scroll with the wheel, zoom with two fingers or with Ctrl or Cmd and the wheel, type on your keyboard, with input methods. Back, Home and Recent apps are under the screen. |
| **Switch between them** | An app that you leave waits as it is, and goes on where it was when you come back, in a moment. A link of an app (`example://`) opens that app. Music, downloads and other work that an app shows a notification for go on meanwhile. Up to three apps stay; the one that was away longest goes first, and begins anew. |
| **Keep them** | Installed apps and their data stay in the storage of the browser and are there again after a reload. |
| **Exchange files** | Drop any other file on the page and it is in the downloads of the device. To get one out, share it in an app and choose "Save to this computer". |
| **Look and listen** | Pictures, films and sounds open on the device itself, out of its files or an app. H.264 and H.265, and the usual kinds of sound. |
| **Copy and paste** | What you copy in an app is in the clipboard of your computer. Apps see what you copied elsewhere only once you paste it. |
| **Be notified** | Your browser can show what apps notify about, while you look at something else. A click brings the app in front. Off until you turn it on. |
| **Take photos and films** | Apps can look through your webcam, or the cameras of a phone, and record what they see. The app asks first, then the browser does. The page shows when it is on, and it goes off when you leave the app. |
| **Speak** | Apps can hear the microphone and record it. The app asks first, then the browser does, and the page shows when it is on. |
| **Be somewhere** | Tell apps where you are, or a place that you type. They ask first, as on a phone, and hear nothing unless you turn it on. |
| **Tilt and shake it** | Apps feel how the device is held: a phone's browser says how the phone moves, and on a computer a small pad tilts it as long as an app wants to know. When an app vibrates, the phone does, or your controller, or the picture shakes. |
| **Play with a controller** | A controller that your browser knows, of an Xbox or a PlayStation for example, is one for apps. |
| **Connect Bluetooth devices** | In Chrome and Edge, with devices of Bluetooth Low Energy such as belts, scales and lamps. When an app looks for one, you choose it in a list of the browser. |
| **Take pictures** | Save the screen as a PNG, copy it to the clipboard, or record it as a video. |
| **See inside** | A log with a filter and levels. Memory, frames and load of the device, one point a second. |
| **Make it yours** | Light and dark, three sizes of screen, sound, and a link that starts with an app: `?app=calculator`. |

![The same workspace in the dark, with an app in front and the figures of the device](docs/workspace-dark.png)

## What does not work

Read this before you expect a phone.

- **The network needs a relay.** A web page cannot open connections, so something has to do it for the apps. `make run` and `make dev` have a relay built in. A copy of the page on a plain web host has none, and apps are offline there ([more](#the-network)).
- **It is slower than a phone.** Code that runs often is translated into WebAssembly, but everything shares one processor, where a phone has eight. A first start of a large app can take half a minute.
- **Web pages inside of apps need Chrome.** `make run` and `make dev` start the Chrome of your computer without a window for them. Elsewhere they stay empty.
- The camera works for apps that use `camera2` or the old `Camera`, and for apps that ask the system for a photo. `MediaRecorder` makes films of up to 1080p and sound recordings; what it records is always H.264 and AAC, whatever the app asks for, and films need a browser that can encode H.264. Apps that encode on their own, with `MediaCodec`, cannot record yet, and neither can native code.
- Bluetooth: no headphones, keyboards or other devices of classic Bluetooth, and a device opens only those of its services that are in the standard, widely used, or named in the code of the app.
- **No Play Store, and Google's services only through microG.** A switch in the settings installs [microG](https://microg.org), free software that stands in for Google Play Services. Apps then find it, and can register for push messages. Signing in with Google and receiving such messages is untried. Purchases, licence checks and Play Integrity do not work.
- One app is on the screen at a time. An app behind it goes on only while it has a visible service, a download or sound, and after a reload none does until you open it. Alarms and push messages do not wake an app.
- Links to web pages open in your browser, also those that an app on the device would take.
- One device at a time. A second tab waits until the first is closed.
- The screen of the device is a picture that the runtime draws, so screen readers cannot read what is on it.

Which apps work is a question for Tinydroid: its [list of tried apps](https://github.com/zhinea/tinydroid/blob/main/docs/apps.md) says more.

## Quick start

You need Node 22, `make`, and the [GitHub CLI](https://cli.github.com), logged in with any account: GitHub hands out builds only to those who are.

    make run

This downloads the runtime of the latest successful build, builds the page around it, and serves it on <http://localhost:8080>. `make run PORT=9000` takes another port.

The page needs a current Chrome, Edge, Firefox or Safari, and has to come from `localhost` or over `https`. Where the browser gives it no disk, as in some private windows, the device works and forgets everything when the tab closes.

## How it is made

```
.github/workflows/build.yml   builds the runtime from a pinned Tinydroid commit   ->  artifact "phonetab-web"
scripts/fetch.sh              downloads that artifact                             ->  dist/
runtime/                      what PhoneTab changes in Tinydroid
scripts/build.sh              builds the program with these changes in Docker     ->  dist/
web/                          the page: React, TypeScript, Tailwind, shadcn/ui    ->  web/dist/
                              with the runtime copied in                          ->  web/dist/runtime/
```

**The runtime.** [build.yml](.github/workflows/build.yml) checks out Tinydroid at a pinned commit and follows its own build instructions: the system image is made out of Google's public Android 11 package, the apps in [apps.txt](apps.txt) are fetched from F-Droid and checked against their checksums, and the program is compiled to WebAssembly. The packs with Android can only be built on Linux, which is why this happens in GitHub Actions. None of the result is stored in this repository.

**The page.** Tinydroid's device runs in a web worker and talks in messages: touches and keys go in; pictures, sound, a log and figures come out. So do files, copied text, notifications, motion and Bluetooth. [web/src/device/](web/src/device) speaks that protocol and nothing else touches it. The rest is an ordinary React app.

| Path | |
|---|---|
| [web/src/device/protocol.ts](web/src/device/protocol.ts) | the messages, and how keys, wheels and text fields become them |
| [web/src/device/device.ts](web/src/device/device.ts) | one run of the device: canvas, worker, input, sound, pictures, and what the page knows about it |
| [web/src/device/motion.ts](web/src/device/motion.ts), [pad.ts](web/src/device/pad.ts), [camera.ts](web/src/device/camera.ts), [blue.ts](web/src/device/blue.ts) | motion, controllers, the camera and Bluetooth of the browser, as the device wants them |
| [web/src/components/](web/src/components) | the stage with the phone, the rail, and the panels |
| [web/mock-runtime/](web/mock-runtime) | a stand-in that speaks the same messages and runs no Android, for development and tests |

## Working on the page

    make dev      # http://localhost:5173
    make check    # lint, types, unit tests and browser tests

`make dev` takes the runtime from `dist/` if `make fetch` has put one there, and the stand-in otherwise. The stand-in is enough for everything but Android itself, and the page says when it is the one that runs. `PHONETAB_RUNTIME=demo make dev` asks for it by name.

The tests run against the stand-in, so they need neither the runtime nor a build of Tinydroid. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## The network

Each connection of an app is a WebSocket to a relay, which opens the real one. What an app encrypts stays encrypted up to the server that it talks to; the relay sees names of servers and amounts of data. It carries TCP only.

The relay in `make run` and `make dev` serves its own page and nobody else's, and does not let apps reach your computer or your local network. `RELAY_LAN=1 make run` allows that. A page that lies elsewhere needs a relay of its own: see [Putting it online](#putting-it-online).

**Web pages inside of apps** are shown by the Chrome, Chromium or Edge of the computer that runs `make run` ([web/browser.ts](web/browser.ts)). It runs without a window, with a folder of its own for each app and never with your profile, and only for a page opened on the same computer. Pages in the files of an app (`file:`) and uploads are not possible yet. `PHONETAB_BROWSER=/path/to/it` names another browser, and an empty one turns this off.

## microG

`make microg` puts it into `dist/`, and `make build` takes it into the page, where nobody loads it before the switch is on. Tinydroid itself does not pretend to be Google. With microG installed, apps are told Google's signature for its two packages, because they accept nothing else. Tinydroid reads certificates without checking the signature itself, so an APK that is made to look like microG would be believed: take it only from here or from its makers. When an app asks for push messages, microG registers the device with Google, without an account.

## Changing the runtime

**The changes to Tinydroid** are in [runtime/](runtime): `core/wj.rs` translates Java code and `core/jit/` ARM64 code (`tools/armtest.mjs` compares that with the interpreter), `www/gl.js` is OpenGL ES 3 on WebGL 2, `www/net.js` and `src/os.rs` are the connections, `core/mic.rs`, `core/camera.rs` and `core/sense.rs` are the microphone, the camera and the sensors of motion, `core/film.rs` and `core/aacenc.rs` turn sound and pictures into files, `patches/` has the lines that change in Tinydroid's own files, among them how apps wait and take turns (`web/www/device.js`), and `java/` is the part of the system that apps talk to: microG, the location, the clipboard, notifications, the camera, recording, the player, controllers and Bluetooth. If an app misbehaves, open the page with `?interpret`: that runs it without the translation, and tells where to look. `make runtime` compiles the changes in Docker and puts the program into `dist/`; the packs with Android and the apps stay as they are. `scripts/java.sh <source tree of Tinydroid>` builds the Java part and the home screen with the Android SDK on your computer and renews the packs.

**Another version of Tinydroid.**

1. Find the commit of a [release](https://github.com/zhinea/tinydroid/releases): `gh api repos/zhinea/tinydroid/commits/<tag> -q .sha`
2. Set `TINYDROID_REF` in [build.yml](.github/workflows/build.yml) to it, and the tag in the comment beside it.
3. Compare its licence, its `docs/building.md` and its `web/www/device.js` with the old ones. If the messages changed, [protocol.ts](web/src/device/protocol.ts) and the stand-in have to follow.
4. Push. When the build is green, `make run`.

**Other apps.** Edit [apps.txt](apps.txt): a name, the package and version code on F-Droid, and the checksum of the APK. Give it a name and a line of text in [catalog.ts](web/src/lib/catalog.ts).

## Putting it online

There are two ways, and the difference is the network.

| | GitHub Pages, or any plain web host | With the server part |
|---|---|---|
| Android and apps | yes | yes |
| Graphics card | yes | yes |
| Apps use the network | no | yes, through the relay |
| Web pages inside of apps | no | only on the computer that runs `make run` |

**GitHub Pages.** This builds the page with the runtime in `dist/` on your computer and puts it on the branch `gh-pages`:

    make publish

The first time, tell GitHub to serve that branch: `gh api -X POST repos/{owner}/{repo}/pages -f 'source[branch]=gh-pages' -f 'source[path]=/'`

**With the network.** For yourself, `make run` has everything. For a page on the web, run the relay on a server of your own (Node 22, `npm ci` in `web/`), behind something that speaks `https`, such as Caddy or nginx, and pass on WebSockets:

    RELAY_ORIGINS=https://you.github.io PORT=8081 node web/relay.ts

Then enter `wss://relay.your-server.example/relay` in the page under Settings, Network. The relay has no accounts and no limits. It looks at which page a visitor comes from, but a program can lie about that, so keep it to people you trust: behind a login, a VPN or a firewall. Hosts such as Vercel do not allow proxies, and a relay is one.

What goes online contains Tinydroid and parts of Android. Read the next section first.

## Licences

The files in this repository are under the [MIT licence](LICENSE). What the build makes is the work of others:

- **Tinydroid** is under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0). Personal and other noncommercial use is free. **Use by a company needs a paid licence from its authors**, and so does making it part of a product.
- **The parts of Android** come from the Android Open Source Project, mostly under Apache 2.0. The build accepts the [Android SDK License Agreement](https://developer.android.com/studio/terms) on your behalf to fetch them.
- **The included apps** are free software from F-Droid, each under its own licence.

[NOTICE.md](NOTICE.md) lists all of it, and the built page carries the full texts.

Tinydroid refuses to be used for botting, mass account creation and cheating, and PhoneTab changes none of that: one device, and no automation of apps that are not your own.

Android is a trademark of Google LLC. PhoneTab is not affiliated with or endorsed by Google or by the authors of Tinydroid.
