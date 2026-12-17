# Workspace overhaul plan (#532)

The owner demos the workspace at 21:00 AEDT on 2026-12-13. Code has to be in
`staging` by 19:30 so there's time to pull and rehearse. This plan splits
[#532](https://github.com/NirjharBhattacharjee/mockingbird/issues/532) into
ten PRs for three coders working side by side, ordered by what the demo
needs first. Nothing here needs money or an account. The hard invariants
in [AGENTS.md](../AGENTS.md) hold for every task, and section 7 lists the
ones these tasks are most likely to trip on.

## 1. What's there today

- **The page.** `apps/web/src/app.tsx` lays out a fixed 288 px sidebar and
  the thread. `thread-view.tsx` puts the conversation beside `VideoPanel`
  at a fixed 42%. The player, the timeline and the selection share state
  inside `video/panel.tsx`'s `Editor`, where nothing outside can reach it.
- **Tokens.** `index.css` already holds shadcn's CSS variables. A theme is
  a second set of the same variables, so no component changes.
- **Colour.** The effects catalog (`apps/daemon/src/effects/catalog.ts`)
  has `color` (exposure, contrast, saturation, gamma, temperature) and
  `lut` (a `.cube` at full strength), and `render` builds a clip's filters
  from it. `scopes` reads a file as numbers. `inspect/hdr.ts` bakes an HDR
  to SDR LUT into the temp folder and applies it with `lut3d`. The five
  looks are `plugin/skills/color-grade/luts/*.cube`. There's no log input,
  no lift, gamma and gain, no curves, and the page can't change colour.
- **Hand edits.** The page sends `HandOp`s (`packages/wire/src/video.ts`),
  `workspace/hand.ts` checks them and passes them to the `edit` tool the
  agent also uses. That's already one state with two writers.
- **Threads.** One socket can watch several, so a side chat needs no new
  transport.
- **The logo.** `docs/assets/logo.png` is the bird, 387 x 489 on a
  transparent background. There's no SVG. `docs/assets/wordmark.png` is
  pixel art, too pale on a light theme. The sidebar shows a clapperboard.
- **Settings.** The desktop app starts the engine on a new port each
  launch, and `localStorage` is per port, so settings kept only there are
  gone on the next launch. They have to live in `workspace.db`.

## 2. Design decisions

Reading on motion tokens, dense UI type and grading tools turned into the
rules below.

**The picture comes first.** The player is the largest thing on the page
and sits on a near-black surround (`--viewer: #0b0b10`) in every theme,
Latte included. A grade judged against a pastel background is judged wrong.

**Direct handling has no delay.** A dragged edge, wheel or slider follows
the pointer 1:1. Only what the page does by itself is animated, with no
bounce, and under `prefers-reduced-motion` every duration is 0.

| Token | Value | Used for |
|---|---|---|
| `--dur-1` | 90 ms | hover, press, focus ring |
| `--dur-2` | 150 ms | tabs, toggles, menus, tooltips |
| `--dur-3` | 220 ms | sidebar collapse, dock open, theme change |
| `--dur-4` | 360 ms | dialogs |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | anything arriving or settling |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | anything leaving |

**On a 4 px grid.** Controls are 32 px tall, in the dock and the sidebar
too, and 44 px on a coarse pointer as today. The dock's tab row is 40 px,
the collapsed rail 48 px, panel padding 16 px (#662). Scrollbars are thin,
with a thumb in the theme's input colour. An edge is 1 px to look at and
8 px to grab, and turns the accent colour on hover. The controls inside the
Colour panel ("Shot in" buttons, sliders, number fields) keep their old size
until #665.

**Type.** Fixed sizes, no fluid type: 12 px labels in sentence case, 13 px
secondary (Tailwind's `text-xs` follows it), 14 px panel text, 15 px
conversation, 16 px panel titles, 20 px welcome. Line height 1.4 in panels
and 1.6 in the conversation. Every number that changes uses `tabular-nums`.

**One accent** marks selection, focus and the playhead. Red, yellow and
green mean state only. **It remembers** panel sizes, the open dock tab,
theme, font and the last thread. Every empty state says what the place is
for and has one action.

**Keys.** Cmd/Ctrl+B sidebar, Cmd/Ctrl+J dock, Alt+1/2/3 dock tabs, Esc
back to the message box. On a focused edge the arrows move it 16 px. In the
colour tab the arrows nudge a control, Shift by ten steps, Alt by a tenth,
and a double click resets it.

### Layout

| Part | Default | Range | Closed |
|---|---|---|---|
| Sidebar | 288 px | 220 to 480 px | a 48 px rail: the bird, New project, Settled, Agents, Settings |
| Review panel | 42% of the main area | 360 px to 70% | hidden, as "Hide video" does now |
| Bottom dock | 320 px, closed at first | 180 px to 70% of the window | hidden |

The dock spans the main area under the conversation and the review panel.
Its tabs are Review, Timeline and Colour. The review panel drops whichever
part the open tab shows, so nothing is on the page twice. Below 1024 px the
page stays as it is now.
The edges are one hand-written `Splitter` of about 90 lines (pointer
capture, arrow keys, `role="separator"`), so no new dependency.

### Themes

Six choices: System (Latte by day, Mocha by night, the new default), Latte,
Frappé, Macchiato, Mocha, and Classic, which is today's palette. The
official values, from `catppuccin/palette` 1.8.0 (MIT), go into
`apps/web/src/themes/catppuccin.css` as `--ctp-*` with the licence text
beside it in `CATPPUCCIN_LICENSE`. No package is added.

| Name | Latte | Frappé | Macchiato | Mocha |
|---|---|---|---|---|
| rosewater | #dc8a78 | #f2d5cf | #f4dbd6 | #f5e0dc |
| flamingo | #dd7878 | #eebebe | #f0c6c6 | #f2cdcd |
| pink | #ea76cb | #f4b8e4 | #f5bde6 | #f5c2e7 |
| mauve | #8839ef | #ca9ee6 | #c6a0f6 | #cba6f7 |
| red | #d20f39 | #e78284 | #ed8796 | #f38ba8 |
| maroon | #e64553 | #ea999c | #ee99a0 | #eba0ac |
| peach | #fe640b | #ef9f76 | #f5a97f | #fab387 |
| yellow | #df8e1d | #e5c890 | #eed49f | #f9e2af |
| green | #40a02b | #a6d189 | #a6da95 | #a6e3a1 |
| teal | #179299 | #81c8be | #8bd5ca | #94e2d5 |
| sky | #04a5e5 | #99d1db | #91d7e3 | #89dceb |
| sapphire | #209fb5 | #85c1dc | #7dc4e4 | #74c7ec |
| blue | #1e66f5 | #8caaee | #8aadf4 | #89b4fa |
| lavender | #7287fd | #babbf1 | #b7bdf8 | #b4befe |
| text | #4c4f69 | #c6d0f5 | #cad3f5 | #cdd6f4 |
| subtext1 | #5c5f77 | #b5bfe2 | #b8c0e0 | #bac2de |
| subtext0 | #6c6f85 | #a5adce | #a5adcb | #a6adc8 |
| overlay2 | #7c7f93 | #949cbb | #939ab7 | #9399b2 |
| overlay1 | #8c8fa1 | #838ba7 | #8087a2 | #7f849c |
| overlay0 | #9ca0b0 | #737994 | #6e738d | #6c7086 |
| surface2 | #acb0be | #626880 | #5b6078 | #585b70 |
| surface1 | #bcc0cc | #51576d | #494d64 | #45475a |
| surface0 | #ccd0da | #414559 | #363a4f | #313244 |
| base | #eff1f5 | #303446 | #24273a | #1e1e2e |
| mantle | #e6e9ef | #292c3c | #1e2030 | #181825 |
| crust | #dce0e8 | #232634 | #181926 | #11111b |

The page's tokens map onto them like this. `background` is base,
`foreground` text, `card`, `popover` and `sidebar` mantle, `secondary` and
`muted` surface0, `muted-foreground` subtext0, `accent` and `input`
surface1, `border` surface0, `primary` mauve with base on it, `ring`
lavender, `destructive` red, `warning` yellow, `success` green, `chart-1`
blue, and the dock and the rail crust. A theme is applied by a
`data-theme` attribute on `<html>`, set in `main.tsx` before React draws.
The page's CSP forbids inline scripts, so it can't go in `index.html`.

### Fonts and logo

System is the default, which is SF Pro on the demo Mac. The other choices
are Rounded, Serif and Mono (`ui-rounded`, `ui-serif`, `ui-monospace`) and
Custom, the name of a family installed on this computer. A name that isn't
installed says so and stays on System. A font file from a project's
library can come later through the route that already serves library
fonts. No font file is added to the repo and nothing is fetched.

A 64 px copy of `docs/assets/logo.png` goes into
`apps/web/src/assets/logo.png` and Bun bundles it. The word "mockingbird"
beside it is live text, so it follows the theme. The rail shows the bird
alone. The demo doesn't need an SVG redraw.

## 3. Colour grading

**One state.** A grade is a clip's `grade` effect in `project.json`, next
to its other effects. It's versioned with the edit, shows up in before and
after, and an adjustment layer can carry one for a whole section. No table
is added to either database.

**Two writers, one path.** The agent writes it with the `edit` tool it
already uses (`{op:"set", id, effects:[{name:"grade", ...}]}`). The person
writes it from the colour tab with a new hand op, `{op:"grade", id,
grade}`, which `workspace/hand.ts` turns into that same `edit` call. Either
way it's one version.

**The settings** are flat numbers, so the catalog's range check covers
them: `input`, `exposure` in stops, `temperature`, `tint`, `contrast`,
`pivot`, `saturation`, then `lift`, `gamma`, `gain` and `offset` each as
`R`, `G`, `B` and `M` for master, four curves (`curve`, `curveR`, `curveG`,
`curveB`) as up to 16 points written the way ffmpeg's `curves` writes them
(`0/0 0.5/0.58 1/1`), and `look` with `lookMix` from 0 to 1. Everything
left out is the identity. There are no nodes. The order is fixed: the
input transform from the camera's log to scene-linear light, then exposure,
temperature and tint in linear light, the display transform (a fixed filmic
curve to Rec.709), lift, gamma, gain and offset, contrast about the pivot,
curves, saturation with Rec.709 luma weights, and last the look.

**Log inputs, first round:** `slog3` (S-Log3 in S-Gamut3.Cine), `vlog`
(V-Log in V-Gamut), `clog3` (Canon Log 3 in Cinema Gamut), `logc3` (ARRI
LogC3 at EI 800 in AWG3), `applelog` (Apple Log in Rec.2020) and `rec709`,
which does nothing. Each is the maker's published decode formula and a
3 x 3 matrix, written out as constants in a new `packages/grade`. D-Log,
F-Log2, N-Log and Blackmagic Film are the same code with other constants
and come later. The person or the agent picks the input. Nothing guesses
it from the file yet.

**One LUT.** `packages/grade` turns a grade into a 33-point `.cube`, the
way `inspect/hdr.ts` bakes its HDR LUT: plain TypeScript, a file in the
temp folder named by the hash of what's in it, no network. The look's
`.cube` is sampled into the same LUT, which is how it gets a mix. The
catalog's `grade` entry returns a `lut3d` filter on that file, with the
BT.709 matrices spelled out as `sdrFilters` does. `render` needs no change
because it already asks the catalog. An HDR source goes through its HDR to
SDR step first, then the grade with `input: rec709`.

**The preview matches the render because it is the render's filter.**
While a control moves, the page asks the server for one frame of the clip
with the grade in the request. The server builds the same LUT and the same
`lut3d` filter and answers with a JPEG, 640 px wide. The player shows it,
and the page draws the scopes (waveform, parade, vectorscope with the skin
line, histogram) from that picture's own pixels. One request is in flight
at a time and the newest wins. On release the page sends the hand op. An
integration test grades one fixture frame through the still route and
through `render`, and fails if they differ by a mean of more than 2 in
255. `scopes` takes an optional `grade` too, so the agent measures the
graded picture before it saves. Task 10, after the demo, plays the same
LUT over the moving video in a shader, tested against the engine's still.

**The colour tab**, left to right: the clips as thumbnails with a dot on
the graded ones, Input and the easy controls (exposure, contrast,
temperature, tint, saturation, the five looks as thumbnails of this frame
with a mix slider), four wheels with a master slider and numbers under
each, curves, then scopes. The easy controls and the wheels edit the same
grade. Hold a key to see the ungraded frame.

## 4. Side chat

A side chat is a thread with `side: true`, one per project, made the first
time it's used. It runs through the same route and `packages/agents`
interface as any thread, so it works with whatever agent CLI the user has
and isn't blocked while the open thread's agent works. It has its own copy
of the edit, so it can't overwrite the open thread's work. The page shows
it in a Chat tab in the sidebar and leaves it out of the thread list,
Settled and "the thread a new window opens".

## 5. Tasks, in merge order

Tasks 1 to 3 touch separate files, start together and merge as they go
green. Paths in the task notes are under `apps/web/src/` unless they start
with a folder name.

| # | Task | Difficulty | Needs | Demo |
|---|---|---|---|---|
| 1 | Shell: resizable panels, collapsible sidebar, bottom dock | hard | none | critical |
| 2 | Grade contract: `packages/grade` types, wire types | easy | none | critical |
| 3 | Store: saved settings and side threads | medium | none | critical |
| 4 | Themes, fonts, logo, Settled at the foot | medium | 1, 3 | critical |
| 5 | Grade engine: LUT, log inputs, effect, still route, scopes | hard | 2 | critical |
| 6 | Colour tab | hard | 1, 2, and 5 to run for real | critical |
| 7 | Side chat in the sidebar | medium | 1, 3, 4 | critical, thin version first |
| 8 | Timeline tab: zoom and keys | easy | 1 | can slip |
| 9 | Review tab: filmstrip and wipe | easy | 1 | can slip |
| 10 | Live shader preview | hard | 5, 6 | after the demo |

**1. Shell.** Owns `app.tsx`, `index.css`, `components/thread-view.tsx`,
`components/sidebar.tsx`, `components/video/panel.tsx`, new
`components/shell/splitter.tsx`, `components/dock/{dock,review-tab,timeline-tab,colour-tab}.tsx`,
`lib/{prefs,layout,editor}.ts*`, new tests, `docs/WORKSPACE.md` section 1,
and a new `docs/WORKSPACE_SHELL.md` with a stub heading per later task.
- The sidebar's edge drags between 220 and 480 px, the review panel's
  between 360 px and 70%. Arrows move a focused edge, a double click resets.
- A button and Cmd/Ctrl+B collapse the sidebar to a 48 px rail and back.
- Cmd/Ctrl+J opens the dock. Timeline shows the existing timeline with its
  rows open, Review the existing versions, Colour an empty state. The
  review panel drops the part the open tab shows.
- `Editor`'s state moves to `lib/editor.tsx`, a context around both.
- Sizes and open states survive a reload (`lib/prefs.ts`, `localStorage`
  for now). Section 2's tokens are in `index.css`.
- Below 1024 px nothing changes. Existing page tests pass untouched. A new
  test drags each edge in headless Chrome. No new dependency.

**2. Grade contract.** Owns new `packages/grade/**`,
`packages/wire/src/video.ts`, `packages/wire/package.json`,
`scripts/imports.ts`, `docs/STRUCTURE.md`, `bun.lock`.
- `packages/grade` exports `Grade`, its ranges and defaults, the input
  names and `checkGrade`. It imports no package.
- Wire re-exports them and adds `Bar.grade?`, the `grade` hand op and
  `ThreadVideo.looks?`. The imports check knows the `wire` to `grade` edge.
- No behaviour changes. Typecheck, lint and unit tests are green.

**3. Store.** Owns `packages/store/src/workspace.ts`,
`packages/wire/src/index.ts`, `apps/daemon/src/workspace/{api,projects,server,instructions}.ts`,
new `apps/daemon/src/workspace/prefs.ts`, their tests, `docs/DATABASE.md`
section 6.
- `GET /api/prefs` answers the saved object, `{}` at first. `PATCH` sets
  the names it's given on it (`null` takes one off), at most 16 KB. It's kept in a `setting` table through
  `packages/store`, behind the token like every route.
- A thread can be made with `side: true`. Asking again for the same
  project answers the one that exists. `Thread.side` reaches the page.
  Watching it doesn't make it the thread a new window opens.
- A side thread's agent is told it's a side conversation. Migrations are
  tested on a temp `MOCKINGBIRD_HOME`, never the real one.

**4. Themes, fonts, logo, Settled.** Owns `index.css`, `main.tsx`, new
`themes/**`, `lib/{prefs,theme,transport}.ts`, `components/sidebar.tsx`,
`components/project-section.tsx`, new `components/{settings,settled,brand}.tsx`,
new `assets/logo.png`, `dev/fake.ts`, the two tests that name "Settled
threads", new tests, its sections of `docs/WORKSPACE_SHELL.md`.
- Settings, at the sidebar's foot and on the rail, switches between the
  six themes at once with no reload. A unit test checks all 104 values
  against the table above, and 4.5:1 for body and muted text.
- Font: System, Rounded, Serif, Mono or an installed family by name. The
  bird and "mockingbird" are at the top left. The clapperboard is gone.
- One Settled entry at the foot, above Agents, lists every project's
  settled threads with Bring back and Delete. The per-project toggles go.
- Theme, font and layout are saved through `/api/prefs`.

**5. Grade engine.** Owns `packages/grade/**`,
`apps/daemon/src/effects/{catalog,filters}.ts`,
`apps/daemon/src/inspect/{scopes,tools,inspect.schema}.ts`,
`apps/daemon/src/workspace/{hand,api,timeline-view,video}.ts`, new
`apps/daemon/src/workspace/{grade,hand-grade}.ts`, tests,
`plugin/skills/color-grade/SKILL.md`, new `docs/COLOUR.md`, `docs/MCP.md`,
`docs/ARCHITECTURE.md`. It starts in `packages/grade` and touches
`workspace/` only after task 3 has merged.
- `effects` lists `grade` with every setting. A graded clip's filter
  string has one `lut3d` whose file is named by the grade's hash.
- The identity grade bakes an identity LUT. Each log input decodes its
  maker's published 18% grey code value to 0.18, give or take 0.002.
- `scopes` with `grade` reads the graded picture. The `grade` hand op
  saves one version, `null` clears it, and the clip's `Bar.grade` comes
  back. It's refused while the agent works, as today.
- The still route answers a graded JPEG, cached by frame and LUT hash. The
  PR gives its measured time. Section 3's match test passes, and
  `bun run test:integration` is run.
- The skill grades with `grade`. `color` and `lut` stay for old projects.

**6. Colour tab.** Owns `components/dock/colour-tab.tsx`, new
`components/colour/**`, `components/video/player.tsx`,
`lib/{grade,use-grade,scopes}.ts`, new `dev/fake-grade.ts` and one import
line in `dev/fake.ts`, tests, its section of `docs/WORKSPACE_SHELL.md`.
- The controls of section 3, each labelled and usable from the keyboard.
- While a control moves the player shows the engine's still, one request
  at a time. On release one `grade` op goes out. The controls then show
  what the server saved.
- Scopes are drawn from the picture the player shows. Hold to compare,
  reset per group and for all, apply to every clip.
- A grade the agent set shows when its turn ends. In headless Chrome on
  the fake, dragging a wheel sends the expected op.

**7. Side chat.** Owns new `components/{side-chat,conversation}.tsx`,
`components/thread-view.tsx`, `components/sidebar.tsx`,
`components/project-section.tsx`, `lib/{last,transport}.ts`, new
`lib/use-items.ts`, `dev/fake*.ts`, tests, its doc section.
- The sidebar has Projects and Chat tabs. Chat is the open project's side
  thread: its messages and a message box that work while the open
  thread's agent is busy.
- The agent picker lists what's installed and names no vendor. Tested
  with the scripted agent: the open thread runs, the side chat answers.

**8. Timeline tab.** Owns `components/dock/timeline-tab.tsx` and
`components/video/{timeline,row}.tsx`. Zoom with Cmd/Ctrl+scroll, Space
plays, the arrows step a frame, S splits at the playhead.
**9. Review tab.** Owns `components/dock/review-tab.tsx` and
`components/video/{versions,compare}.tsx`. Versions as a strip, the picked
one as before and after with a wipe handle.
**10. Live shader preview.** Owns new `components/colour/live.ts` and a
LUT route in `apps/daemon/src/workspace/grade.ts`.

## 6. Who runs what

| Lane | From 13:40 | Then | Then | If time |
|---|---|---|---|---|
| A | 1, merged by 14:50 | 6, to 18:00 | | 9 |
| B | 2, to 14:15 | 5, to 17:00 | helps 6 against the real engine | |
| C | 3, to 14:40 | 4, to 16:30 | 7, to 18:15 | 8 |

Running together is safe for 1, 2 and 3, then for 4, 5 and 6, then for 5,
6 and 7. Tasks 4, 7 and 8 share the sidebar and `transport.ts`, so they
stay in one lane, in that order. Task 6 builds on the page's fake server
until task 5 merges.

**The cut line.** Nothing new starts after 18:30. From 19:00 to 19:30 is
for the last merges and one run of the real page on `staging`. If the
clock is short, each task has a thinner version:
- Task 1: the dock with empty tabs. The timeline and versions mount later.
- Task 4: themes, the logo and Settled. Fonts follow.
- Task 5: `slog3`, `applelog` and `rec709`, the wheels, contrast,
  saturation and the look mix. Curves and the `scopes` argument follow.
  Qualifiers, windows and noise reduction are not in this round at all.
- Task 6: the easy controls, the wheels, the waveform and the vectorscope.
  The curve editor, parade and histogram follow.
- Task 7: the Chat tab with the default agent and no picker.

Tasks 5 and 6 are the critical path. If 5 isn't merged by 17:30, lane C
stops task 7 and takes the rest of 6.

## 7. Limits to watch

- **Files near their cap.** `workspace/api.ts` is at 343 of 350 lines,
  `hand.ts` at 349, `runs.ts` at 350, `dev/fake-video.ts` at 343. New
  routes, checks and fakes go in new files, with a line or two in the old
  one. `docs/ARCHITECTURE.md` is at its cap of 631, so a line added there
  comes with a line removed. `docs/MCP.md` has 4 lines left, so the grade
  goes in a new `docs/COLOUR.md`. `docs/WORKSPACE.md` has 53 left, so the
  shell gets its own doc.
- **The page's rules.** No network: themes, the logo and fonts are in the
  bundle or already on the computer, and our own code bakes the LUTs. No
  git words: a grade is a version. No vendor: the side chat goes through
  `packages/agents`. Only the engine writes the databases. Every new
  control is tested in the pinned Chrome on the fake server.
- **Open PRs.** #490 touches `apps/desktop` and one line of WORKSPACE.md.
  #364 touches `docs/STRUCTURE.md` and `scripts/imports.ts`, as task 2
  does. Neither is in this run's order, so whichever merges later rebases.
- **The demo needs a log clip.** None ships in the repo and the tests
  make a synthetic one, so the owner brings a real S-Log3 or Apple Log clip.
- **The default theme changes** to Catppuccin. Classic keeps today's look.
