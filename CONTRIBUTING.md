# Contributing

Thank you for looking into PhoneTab. This page says where a change belongs and how to check it.

## Where does it belong?

| What you saw | Where it goes |
|---|---|
| An app does not start, draws wrongly or is slow | [Tinydroid](https://github.com/zhinea/tinydroid/issues). PhoneTab changes how it runs the code of apps, draws OpenGL and reaches the network (`runtime/`). If the app works with `?interpret` behind the address, or with these switched off in the settings, the problem belongs here. |
| The page around the device: panels, keys, pictures, the log, settings | Here. |
| The build of the runtime or the list of included apps | Here: [build.yml](.github/workflows/build.yml), [apps.txt](apps.txt). |

## Setting up

You need Node 22 and `make`.

    make dev

starts the page on <http://localhost:5173>. Without a runtime in `dist/` it runs a stand-in that speaks the device's messages and draws a few plain screens. That is enough for work on everything but Android itself. `make fetch` gets the real runtime and needs the GitHub CLI.

## Before you send a change

    make check

runs the linter, the type checker, the unit tests and the browser tests. The browser tests need Chromium once: `npx --prefix web playwright install chromium`.

- A change in behaviour comes with a test: in [web/e2e/](web/e2e) when it is something a visitor does, beside the code as `*.test.ts` when it is a rule such as which key becomes which code.
- The device's messages are Tinydroid's. If you need another one, it has to exist upstream first; then [protocol.ts](web/src/device/protocol.ts) and [the stand-in](web/mock-runtime/device.js) follow together.
- Text on the page says what happens in plain words, and says what does not work before somebody finds out.
- The look of the page is described in [DESIGN.md](DESIGN.md). A new control takes an existing one as its model.

## Commits

One change, one commit. The first line says in a plain sentence what is different for somebody who uses PhoneTab, for example "Keep the log where it was when a new line arrives". A few lines below it may say why.

## Licence

Your contribution is under the [MIT licence](LICENSE), like the rest of this repository. Do not add files of Tinydroid, of Android or of an app: the build fetches them, and [NOTICE.md](NOTICE.md) says why they are not here.
