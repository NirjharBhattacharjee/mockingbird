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
from the repo two folders up. The app and the engine look for tools on the
`PATH`, then in `~/.bun/bin`, `~/.local/bin`, `/opt/homebrew/bin`,
`/usr/local/bin` and the installer's `bin/bun-*` under `~/.mockingbird` (or
`MOCKINGBIRD_HOME`), since an app opened from the Finder gets a short `PATH`.
The first Bun there that is 1.4 or newer is used. `MOCKINGBIRD_ENGINE` (a JSON
array of argv) replaces the whole command.

## Build the installers

```sh
bun run dist                   # out/mockingbird-<version>-<os>-<arch>.{dmg,exe,AppImage}
bun test/smoke.ts --packaged   # the smoke run on the packed app
```

`bun run dist` (through `build/dist.cjs`, which needs Node.js on the PATH: it runs
electron-builder with it, and says so if `node` is missing or is really Bun) builds for the system it runs on: a dmg on macOS, an NSIS
installer on Windows, an AppImage on Linux. electron-builder packs the app from
the Electron in `node_modules`, with `build/icon.png` as its icon. Nothing is
signed with an identity, notarized or published (`--publish never`, `"publish": null`, so a
`GH_TOKEN` in the shell writes no update config), and a certificate in the shell
(`CSC_LINK`, `WIN_CSC_LINK`) is ignored. The installers run nothing of ours, and the
Windows installer doesn't start the app when it finishes. The one signature is an ad-hoc one on the Mac
app, from `build/sign.cjs`, because Apple Silicon won't open an app whose
signature electron-builder broke. A dmg downloaded from elsewhere needs
right-click, Open the first time; a Windows installer shows SmartScreen's
warning.

The smoke run starts the packed app (`out/mac-arm64`, `out/win-unpacked` or
`out/linux-unpacked`) against the stub engine. `--app <path>` starts another one instead: an
installed app, or the AppImage, always with its sandbox on. The packed
app still finds the engine through a checkout: `MOCKINGBIRD_ROOT`, else the
nearest one above the executable (above the `.AppImage` file, on Linux), as
`apps/cli` does. With none it says so in a dialog. The variable has to be visible to the
desktop session, so one exported in a terminal isn't seen by an app opened from the Finder, the
Start menu or a launcher. An installed engine comes later. `--lookup` runs the packed app without
`MOCKINGBIRD_ENGINE`, against a checkout whose engine is the stub, and
`--no-checkout` checks the message when there's none.

`.github/workflows/desktop-dist.yml` does this on macOS, Windows and Linux when
`apps/desktop` or that file changes. It then starts the app from each installer: a copy taken out
of the dmg, the app the Windows installer put in place, and the AppImage itself. The Windows part
is `test/installer.ps1`. It installs silently and then as a double-click does, checks that nothing
of ours is running after either, and uninstalls. The workflow keeps that system's installer and a
screenshot for three days as a workflow artifact. The screenshot is best effort: on Linux
under xvfb the smoke run can't always take one, and says `NO SCREENSHOT` instead. The Linux
job also checks the AppImage's menu entry for `--no-sandbox`.

`linux.executableArgs` in `package.json` isn't there for the flag it holds. With an empty list
electron-builder puts `--no-sandbox` in the AppImage's menu entry, which turns off Chromium's
sandbox for the page. The flag it holds, `--disable-accelerated-video-decode`, only repeats what
`main.ts` already sets (#698), so it does nothing else.

### The AppImage on Ubuntu 24.04 and later

It doesn't start there as downloaded. It needs two things, once:

1. The FUSE 2 library, which the AppImage uses to open itself. Without it, it says
   `error loading libfuse.so.2`.
2. Permission to create user namespaces, which Chromium's sandbox is built on and Ubuntu refuses to
   most programs. Without it, it stops with `The SUID sandbox helper binary was found, but is not
   configured correctly`.

Keep the AppImage in a folder of your own that nobody else can write to, not `/tmp` or a shared
one, and keep only one version there. Run this in that folder:

```sh
sudo apt-get install -y libfuse2t64
if app="$(realpath -e mockingbird-*.AppImage)" && [[ "$app" =~ ^[[:alnum:][:blank:]/._+-]+$ ]]; then
  sudo tee /etc/apparmor.d/mockingbird <<EOF
abi <abi/4.0>,
profile mockingbird "$app" flags=(unconfined) {
  userns,
}
EOF
  sudo apparmor_parser -r /etc/apparmor.d/mockingbird
else
  echo "Nothing allowed: this folder needs exactly one mockingbird AppImage, and a plain path." >&2
fi
```

It stops when there's no AppImage or more than one, and when the path has a character such as `*` or
`[`, which AppArmor would read as a pattern that fits other files too.

What this weakens: Ubuntu has that limit because user namespaces let a program reach parts of the
kernel that have had security bugs. The profile lifts it for the file at that path and for
everything it starts: the engine, the agent CLIs the engine runs, and what those run. It goes by the
path and not by what's in the file, so any program running as you can put another file there and get
the permission too.

Run the steps again after each update, because the version is in the file's name, and whenever you
move or rename the AppImage. Delete the old version first. To undo them, run
`sudo apparmor_parser -R /etc/apparmor.d/mockingbird` and delete that file.

Don't start it with `--no-sandbox` instead: that takes away the protection between the page and
the rest of your computer. CI runs the block above, read from
this file, on Ubuntu 24.04 and on `ubuntu-latest`.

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
`--no-sandbox`, in the test only and never with `--app`.

In a smoke run the dialogs don't open: they answer with the paths the test
puts in `MOCKINGBIRD_SMOKE_PICKS`. Without `--smoke` that variable is ignored,
so the page only gets paths a person picked (`test/picks.test.ts` checks it).

## What it does

- One window, on the engine's origin only. Navigation elsewhere is blocked;
  a web link opens in the user's own browser.
- Folder and file dialogs for the page, as `window.mockingbirdDesktop`
  (the `Desktop` type in `packages/wire`). Only the window's own page may ask.
- Full screen is allowed, for the player. Every other permission request
  (camera, microphone, location) is refused.
- Loads the page again when its process ends. On Linux it also keeps that process out of
  core dumps (with `prlimit`, from util-linux): with the sandbox on, the system's crash
  reporter can otherwise hold a crashed page, and the window stays blank.
- Quits when the window closes and stops the engine.
- Keeps nothing of its own between runs: the page's storage is in memory.

## What it doesn't do

- No updater, no crash reporter, no analytics, no network call of its own.
- No editing logic and no page of its own. If the engine can't start it shows
  a dialog with the end of the engine's log, and quits.
- Finds the engine only through a checkout, even when packed.
