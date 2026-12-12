# apps/desktop

A window for mockingbird's workspace. It starts the engine, reads the address
the engine prints, and shows that page. Nothing else.

It lives outside the root workspace, with its own `package.json`, `bun.lock`
and `tsconfig.json`, so nobody who only wants the engine downloads Electron.

## Run it in development

```sh
cd apps/desktop
bun install --frozen-lockfile
bun run fetch-electron   # first time: downloads Electron's binary
bun run start            # builds, then opens the window
```

`fetch-electron` gets the binary from Electron's release on GitHub and checks
it against `node_modules/electron/checksums.json`, the sums the `electron`
package ships. Running `electron` does the same if the binary is missing.

The engine is `bun apps/daemon/src/cli.ts workspace --port 0 --json`, found
from the repo two folders up. Bun is looked for on the `PATH`, then in
`~/.bun/bin`. `MOCKINGBIRD_ENGINE` (a JSON array of argv) replaces the whole
command.

## Build the Mac app

```sh
bun run dist             # out/mockingbird-<version>-<arch>.dmg
bun test/smoke.ts --packaged   # the smoke run on the built app
```

electron-builder packs the app from the Electron in `node_modules`, with
`build/icon.png` (the logo on a rounded square) as its icon, and
`build/sign.cjs` signs it ad hoc, because Apple Silicon won't open an app whose
signature electron-builder broke. There's no Apple identity, no notarizing and
no publishing. A dmg built on this Mac opens with a double-click; one
downloaded from elsewhere needs right-click, Open the first time.

The built app has no checkout around it, so it runs `mockingbird workspace
--port 0 --json` instead, finding `mockingbird` on the `PATH` or in
`~/.local/bin`, `/opt/homebrew/bin` or `/usr/local/bin`. It adds those folders
to the engine's `PATH` too, since an app started from the Finder gets a short
one. The command's checkout must have the workspace (it's on `staging`).

Other scripts: `bun run typecheck`, and `bun run smoke`, which opens the
window on a stub engine, waits for the page's ready signal, checks the desktop
bridge, saves a screenshot with `--screenshot <file>`, and checks the engine
is gone. `bun test/smoke.ts --real` runs it against the real engine with the
scripted agent, and also checks the paths the window hands the page: it opens
a folder as a project and adds two files through the dialogs, then drops files
on the library and on the message box. A file with a real path goes in by its
path (`pathOf`), with nothing uploaded; one with no path is uploaded. Both runs
check that a frame inside the page has no `mockingbirdDesktop` bridge, and no
more: the refusal of a call from a frame or another origin (`own()` in
`main.ts`) is untested. On Linux use `xvfb-run`; with `CI` set it also passes
`--no-sandbox`, in the test only.

In a smoke run the dialogs don't open: they answer with the paths the test
puts in `MOCKINGBIRD_SMOKE_PICKS`. Without `--smoke` that variable is ignored,
so the page only gets paths a person picked (`test/picks.test.ts` checks it).

## What it does

- One window, on the engine's origin only. Navigation elsewhere is blocked;
  a web link opens in the user's own browser.
- Folder and file dialogs for the page, as `window.mockingbirdDesktop`
  (the `Desktop` type in `packages/wire`). Only the window's own page may ask.
- Every permission request (camera, microphone, location) is refused.
- Quits when the window closes and stops the engine.
- Keeps nothing of its own between runs: the page's storage is in memory.

## What it doesn't do

- No updater, no crash reporter, no analytics, no network call of its own.
- No editing logic and no page of its own. If the engine can't start it shows
  a dialog with the end of the engine's log, and quits.
- Only a Mac build so far. Windows, Linux and a CI build are #468.
