# The workspace's shell

The frame the page's parts sit in: the list, the conversation, the video
panel and the dock. Built in
[#534](https://github.com/NirjharBhattacharjee/mockingbird/issues/534), part
of [#532](https://github.com/NirjharBhattacharjee/mockingbird/issues/532).
What a user sees is in [WORKSPACE.md §1](./WORKSPACE.md#1-what-a-user-sees).

## 1. Layout

At 1024 px and wider:

| Part | Default | Range | Closed |
|---|---|---|---|
| List (`#sidebar`) | 288 px | 220 to 480 px | a 48 px rail: the bird (unfolds it), New project, Open a folder, Settled threads, Agents, Settings |
| Video panel (`#review-panel`) | 42% of the main area | 360 px to 70% | hidden by Hide video |
| Dock (`#dock`) | 320 px, closed at first | 180 px to 70% of the window | folded to nothing, and can't be tabbed into |

The main area is a grid: the conversation and the video panel side by
side, the dock under both. The dock's tabs are Review (the versions),
Timeline (the timeline with all its rows) and Colour. The video panel
leaves out the part the open tab shows, so nothing is on the page twice.
Below 1024 px none of this applies and the page is as it was.

**Edges.** One `Splitter` (`components/shell/splitter.tsx`), a focusable
`role="separator"`: 1 px to look at, 8 px to grab, the accent colour on
hover. A drag writes a CSS variable on the panel (`--side`, `--review`,
`--dock-h`), so the page doesn't re-render while it moves, and saves the
size when let go. The arrows move a focused edge 16 px, Home and End take
it to its limits, a double click puts it back.

**Keys.** Cmd+B (Ctrl+B off a Mac) folds the list, Cmd+J opens the dock,
Alt+1, 2 and 3 pick its tab, and the arrows move between tabs.

**Motion.** Only folding the list and opening or closing the dock ease
(`--dur-3`, `--ease-out` arriving, `--ease-in` leaving). A drag, an arrow
key or a reset moves an edge at once. Under `prefers-reduced-motion` every
duration is 0. The motion, size and type tokens are on `:root` in
`index.css`.

**Kept.** `lib/prefs.ts` keeps the page's settings (the layout, the theme
and the font) as one object behind `getPref` and `setPref`. The engine
saves it (`GET` and `PUT /api/prefs`, the whole object, at most 16 KB),
because the desktop app starts the engine on a new port each launch and a
browser keeps local storage per port. A change is sent 400 ms after the
last one, so a drag is one save. Local storage keeps a copy, read before
anything is drawn so the theme doesn't flash; the engine's object wins
once it answers, and the page waits at most a second for it.

**One editor.** `lib/editor.tsx` holds what the player, the timeline and
the versions share (where the player is, what's selected, the one change
being made) in a context around the video panel and the dock, so a part
works the same in either.

## 2. Themes, fonts and the logo

Built in [#537](https://github.com/NirjharBhattacharjee/mockingbird/issues/537).
Settings is the gear beside Agents at the list's foot, and on the rail.

**Themes.** System (the default: Latte by day, Mocha at night), Latte,
Frappé, Macchiato, Mocha and Classic, the palette from before. Each is a
card with a small workspace drawn in its own colours. Picking one changes
the page at once, with no reload: `lib/theme.ts` sets `data-theme` on
`<html>`, and the colours ease over `--dur-3` (none under reduced motion).
`main.tsx` sets it from the saved copy before React draws, and the page's
CSS is Latte or Mocha (by the system's light or dark) before any is set.

`themes/catppuccin.css` holds the four flavours' 26 values each, from
catppuccin/palette 1.8.0, as `--ctp-*`, with the MIT licence beside it in
`themes/CATPPUCCIN_LICENSE`. `index.css` maps the page's tokens onto them
as the plan's table says, with one change: muted text is `subtext1`, not
`subtext0`, and in Latte the muted and secondary surfaces are `crust` and
the accent `surface0`, a step lighter than in the dark flavours. That keeps
body and muted text at 4.5:1 or better on every surface they're drawn on
(`subtext0` on `surface0` is 3.2:1 in Latte). `test/themes.test.ts` checks
the 104 values against the plan and every pair the page draws, in the four
flavours and Classic. `themes/classic.css` sets the tokens itself. Every
element with a `data-theme` gets its theme's tokens, so a swatch can show a
flavour inside a page in another. `--dock` (crust) colours the rail.

**Fonts.** System, Rounded, Serif, Mono (`system-ui`, `ui-rounded`,
`ui-serif`, `ui-monospace`) or Custom, a family installed on this
computer, typed by name. It's checked by measuring text in it against the
fallbacks, because `document.fonts.check` says yes to any name. One that
isn't there says so and the page stays on System. Nothing is fetched.

**Logo.** `assets/logo.png` is a 64 px tall copy of `docs/assets/logo.png`,
drawn at 28 px with "mockingbird" beside it as live text, top left. The
rail shows the bird alone, as the button that unfolds the list.

**Settled.** One entry at the list's foot, above Agents, holds every open
project's settled threads under their project's name, to bring back or
delete. A project's side chat is never listed there.

## 3. Colour tab

Not built yet (task 6). `components/dock/colour-tab.tsx` shows an empty
state until then.

## 4. Side chat

Not built yet (task 7).

## 5. Timeline tab

Not built yet (task 8). `components/dock/timeline-tab.tsx` shows the
timeline as it is.

## 6. Review tab

Not built yet (task 9). `components/dock/review-tab.tsx` shows the
versions as they are.
