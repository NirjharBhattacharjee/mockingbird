# The workspace's shell

The frame the page's parts sit in: the list, the conversation, the side
panel and the dock. Built in
[#534](https://github.com/NirjharBhattacharjee/mockingbird/issues/534), part
of [#532](https://github.com/NirjharBhattacharjee/mockingbird/issues/532).
What a user sees is in [WORKSPACE.md §1](./WORKSPACE.md#1-what-a-user-sees).
The side panel's tabs and the dock's menu came in
[#663](https://github.com/NirjharBhattacharjee/mockingbird/issues/663).

## 1. Layout

At 1024 px and wider:

| Part | Default | Range | Closed |
|---|---|---|---|
| List (`#sidebar`) | 288 px | 220 to 480 px | a 48 px rail: the bird (unfolds it), New project, Open a folder, Settled threads, Agents, Settings |
| Side panel (`#review-panel`) | 42% of the main area, at full height | 360 px to 70%, leaving the conversation 320 px (a narrower area gives the panel less) | hidden by its icon; another icon makes it fill the window |
| Dock (`#dock`) | 320 px, closed at first; on Colour 460 px (at most 52% of the window) until it's dragged | 180 px to 70% of the window, leaving the conversation 240 px and its header above it (a shorter window gives the dock less) | folded to nothing, and can't be tabbed into |

The main area is a grid: the conversation under its header, the side
panel beside both at full height, and the dock under all of it. The edges'
limits are set together (#570): the area is a size container, and the
panel's width and the dock's height are capped by what the conversation and
its message box keep (`CONVERSATION` and `HEADER` in `lib/layout.ts`), so
neither edge, nor a wide list, squeezes it to nothing.

**Tabs** (`lib/surfaces.ts`, `components/shell/`). Five things open as tabs:

| Tab | Key | Holds | How many |
|---|---|---|---|
| Video | V | the player and the timeline (`components/video/panel.tsx`) | one |
| Colour | C | grading (§3) | one |
| Review | R | what changed, and the history (§6) | one |
| Side chat | S | a chat with an agent (§4) | any number, each shown only in its own project |
| Library | L | the project's files (`LibraryView` in `components/library.tsx`) | one |

- The side panel has a row of tabs, a + that opens the picker, and three
  icons at the top right: fill the window, the dock, the side panel. Each
  icon has a tooltip and a label for screen readers, and no words. With the
  side panel hidden, the icons are in the conversation's header.
- The picker lists the five with their keys, and each key opens its tab
  while the picker shows (ahead of the timeline's keys, so S opens a chat
  and splits nothing). Escape goes back to the tabs. Closing the last tab
  shows it.
- The dock shows one thing at a time, picked from the menu in its corner.
- **One place.** Video, Colour, Review and Library are each in one place.
  Picked in the dock's menu, one leaves the side panel; opened from the
  picker, it leaves the dock, which shuts. There's one player, so two Video
  tabs would fight over it. A thing replaced in the dock's menu goes to the
  side panel as a tab, not picked. Shutting the dock, from its ✕, its icon
  or Cmd+J, puts what it showed back in the side panel as the picked tab
  and shows the side panel, so the player never leaves the screen with it,
  and opening the dock takes it out again. A side chat docked in one
  project shuts the dock in another and waits as a tab in its own.
- The tabs open but not picked stay as they were, hidden, so the player
  keeps its place and a chat its scroll. Colour is the exception: it's
  drawn only while it's picked or docked, since it drives the player's
  picture. Its unsaved moves are kept (`lib/grade-draft.ts`), and a save
  out when it closes is told its own answer (`whenAnswered` in
  `lib/use-change.ts`), so reopening it shows that save saved or refused,
  whatever a later change did. A hidden Video tab's keys (Space, the
  arrows, S) do nothing.
- What moves between the dock and the side panel keeps what it was doing:
  a side chat's message (`lib/drafts.ts`) and Library's files coming in,
  with how far they've got and which failed (`useImport` in
  `lib/library.ts`). Those results go once the import is over and no
  Library view of the project is open, so the next one opens on the files.
- The open tabs, the picked one and what the dock shows are kept between
  visits (`layout.tabs`, `layout.picked`, `layout.docked`). A layout saved
  before the tabs is read once and carried over: its panel becomes the
  Video and Review tabs, and the dock's old tab (`layout.tab`) what it
  shows, with Timeline as Video.
- Colour's Save grade goes in the dock's header row when Colour is in the
  dock (`components/shell/actions.ts`), and in Colour's own row in the side
  panel.

Below 1024 px there's no dock, no edges and no icons. The header's switch is
Conversation / Tabs, and Tabs fills the window with the side panel. With the icons
hidden, the Tabs switch takes the needs-you mark (`narrowAsks` in
`lib/use-chats.ts`) while a side chat waits and its tab isn't the one showing.

**Edges.** One `Splitter` (`components/shell/splitter.tsx`), a focusable
`role="separator"`: 1 px to look at, 8 px to grab, the accent colour on
hover. A drag writes a CSS variable on the panel (`--side`, `--review`,
`--dock-h`), so the page doesn't re-render while it moves, and saves the
size when let go. The arrows move a focused edge 16 px, Home and End take
it to its limits, a double click puts it back.

**Keys.** Cmd+B (Ctrl+B off a Mac) folds the list, Cmd+J opens or shuts the
dock, Alt+1 to 9 pick the side panel's tabs, and the arrows, Home and End
move between tabs. The dock's menu opens with Enter or Space and is walked with the
arrows. When a fold or a close removes the control that had the keyboard,
the keyboard goes to the one that undoes it (Unfold or Fold the list, the
dock's icon, the tab picked after a tab is closed, the picker); a change
made with the keyboard elsewhere leaves it there.

**Motion.** Only folding the list, opening or closing the dock and the
Colour tab taking its own height ease (`--dur-3`, `--ease-out` arriving,
`--ease-in` leaving). A drag, an arrow key or a reset moves an edge at once. Under `prefers-reduced-motion` every
duration is 0. The motion, size and type tokens are on `:root` in
`index.css`.

**Kept.** `lib/prefs.ts` keeps the page's settings (the layout, the theme
and the font) as one object behind `getPref` and `setPref`. The engine
saves it (`GET` and `PATCH /api/prefs`, at most 16 KB), because the
desktop app starts the engine on a new port each launch and a browser
keeps local storage per port. A change is sent 400 ms after the last one,
so a drag is one save. A save carries only the names this window changed
(`null` takes one off), and the engine sets them on what it holds in one
step, so two windows saving at once each keep theirs. A save that gets no
answer is sent again on its own, 800 ms later and twice as long each time
up to 30 s. One the engine refuses (over 16 KB) isn't: its names go with
the next change. Settings says "Saved" only once the engine answered, and
says so when it didn't or refused; a pick there is built on the latest look, so a font
another window chose since isn't written back. Local storage keeps a copy, read before
anything is drawn so the theme doesn't flash; the engine's object wins
once it answers, and the page waits at most a second for it. The layout
is one setting per field (`layout.side`, `layout.dock`, and so on), so a
window with an old copy saves only the field it changed.

**Switching threads.** The page keeps the last conversation and video it
was sent for each of the 20 threads opened last (`lib/seen.ts`), so going
back to one shows it at once while it's fetched again behind, with no
skeleton (#570). Only a thread not yet opened in this page shows one.
Until that fetch lands, the video shown is for looking at only: its clips
may be in an old order, so nothing on it can be changed or dragged.

**One editor.** `lib/editor.tsx` holds what the player, the timeline and
the versions share (where the player is, what's selected, the one change
being made) in a context around the side panel and the dock, so a tab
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
`subtext0`, and the muted, secondary and accent surfaces are one colour:
`crust` in Latte and `surface0` in the dark flavours. That keeps body and
muted text at 4.5:1 or better on every surface they're drawn on, a hovered
or picked row included (`subtext0` on `surface0` is 3.2:1 in Latte, and
`subtext1` on Frappé's `surface1` 3.92:1). A picked row is told apart by a
bar in the primary colour as well. `test/themes.test.ts` checks
the 104 values against the plan and every pair the page draws, in the four
flavours and Classic. `themes/classic.css` sets the tokens itself. Every
element with a `data-theme` gets its theme's tokens, so a swatch can show a
flavour inside a page in another. `--dock` (crust) colours the rail.

**States.** Every row and card that can be picked shares one set of states
in `states.css`: `.row` (the list's threads, Library and toggles) and `.tile`
(starter prompts, a question's options, the theme and font cards). Hover
puts it on the accent, a press settles it (98%), the keyboard's focus rings
it in `--ring`, and a picked one (`data-picked`, or a checked radio inside)
keeps the accent with a primary bar or border. A thread's bar slides from the thread picked before (`lib/slide.ts`). Buttons press the same way (not under reduced motion), and a ghost button's hover is a tint of the text colour, since the accent is the rail's own colour.
Motion is `--dur-1` and `--dur-2`, so none under reduced motion.
Pictures sit on `--viewer`, and words or rings drawn over one use
`--on-viewer`; a dialog's backdrop is `--scrim`. Both are the same in every
theme.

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
delete. A project's side chats are never listed there. A thread whose agent is
working or waiting on a question isn't settled, and its project isn't archived,
until the agent is stopped (#913). A message to a settled thread, or in
an archived project, is refused until it's brought back.

## 3. Colour tab

The Colour tab grades the clip under the playhead
(`components/dock/colour-tab.tsx`, the controls in `components/colour/`).
Down its left side are the video's clips, with a full dot on each graded
one and a hollow dot on each with a grade not saved yet. Picking one moves
the playhead to it. The pages share one grade, and a page that sets
anything has a dot on its tab. The tab opens on the page used last, and one
of the nine pages before #665 opens on the page it went to
(`pageOf` in `components/colour/views.tsx`). The five pages:

- **Basic**: Light (exposure, contrast, highlights, whites, shadows,
  blacks), Colour (temperature, tint, saturation, vibrance, and what the
  footage was shot in: Rec.709, S-Log3, V-Log, C-Log3, LogC3, Apple Log),
  and Look (the five looks as thumbnails of this frame, a mix and a LUT).
  Picking the input and a look is two clicks.
- **Wheels**: lift, gamma, gain and offset, each a colour wheel with a
  master slider, the shadows, midtones and highlights zone wheels and their
  balance. Under **Numbers**, folded: each wheel's red, green and blue,
  each zone's a and b, and the CDL's slope, offset, power and saturation.
- **Curves**: luma, red, green and blue beside the five secondary curves
  (hue/hue, hue/sat, hue/luma, luma/sat, sat/sat), up to 16 points each.
- **Finish**: grain, halation, bloom, vignette, diffusion and sharpen, three
  by two.
- **Match**: below.

The layout follows Colour's own width (container queries), so the dock and
the side panel use the same one. From 56rem wide, the clips run down the
left, the page fills the middle and the scopes sit on the right; each
page's sections share the width equally, so none leaves a gap at its right
(`test/colour-layout.integration.test.ts` measures under 10% empty on every
page at 1440 and 1920 px, from 18 to 86% before). Narrower, it's one
column: the picture, the page's tabs, the clips as a row, the page, the
scopes and, in the side panel, Save grade at the bottom. When the Video tab
isn't on screen (`videoShows` in `lib/surfaces.ts`; a docked Video counts only
at 1024 px and wider, where the dock is drawn), Colour shows the graded still
itself, above one scope rather than two.

Every control has a label and works from the keyboard. Sliders and wheels
follow the pointer 1:1. Shift drags finely, a double click resets, and the
arrows nudge (Shift by ten steps, Alt by a tenth). Every number can be
typed. Sliders snap to their default. On a focused curve, `[` and `]` pick
a point, the arrows move it and Delete takes it off. Its points can also be
typed as `x/y` pairs.

While the tab is open and the video is paused, the player shows the
engine's graded still in place of the video:
`GET /api/threads/<id>/still?file=…&t=…&w=640&grade=<JSON>`, which is the
clip's `Bar.still` with a width and what the grade changes (`lib/grade.ts`).
It's of the frame under the playhead: `t = from + (time − start) × speed`,
to a tenth of a second, so each new moment is one new decode. The badge
over it says the moment, as in "Graded · 0:02.0". While the video plays,
the still steps aside and holds the moment it was paused at, and the live
view takes its place ([COLOUR.md §11](./COLOUR.md)) from three routes:
`GET /api/threads/<id>/source?file=…`, the clip's whole video file,
`GET /api/threads/<id>/tags?file=…`, its range and matrix tags, and
`GET /api/lut?grade=<JSON>`, the grade's `.cube`. It stops above
the player's own controls and lets the pointer through, so play and scrub
work with the tab open. Before anything is rendered it fills the empty
player, with the render buttons under it. Picking another clip takes the
last clip's still and scopes down at once. One request is out at a time. A move made while one is
out waits, and only the newest waiting move goes next, so the picture never
steps back. A failed request leaves the last picture and says so. Two
scopes beside the controls are drawn from that same still
(`lib/scopes.ts`): a waveform, an RGB parade, a vectorscope with the skin
line, or Levels, a line per channel over a soft shade of its colour
(#665). Holding the compare button, or `\`, shows the frame
as shot.

A move shows at once and isn't saved (#661). Unsaved grades are kept per
thread and clip in the tab's session storage (`lib/grade-draft.ts`), so
moving between clips or tabs, or a reload, keeps them, and the controls
show the unsaved grade over the saved one. **Save grade** (or Cmd/Ctrl+S),
in the dock's header row, sends one edit through
`POST /api/threads/<id>/edit`: `{ video, ops: [{ op: "grade", id, grade }] }`
with one op per clip that has an unsaved grade, so one save is one
version. `grade` holds only the settings away from their defaults, or
`null` when there are none. Discard puts back what's saved on every clip.
The line beside the buttons says "Unsaved on clip 5", "Saving…" or "Saved
just now"; after a save in a thread whose edit isn't the video's yet, it
offers "Keep it in the video", which opens the same question as Keep this
version.

What the server has settles each unsaved grade once no save is out. If
it's the unsaved grade, that grade is saved and goes. If it's what the
last save sent and the person moved on since, the moves since stay
unsaved; this is what stops a landing save wiping out a change made while
it was out. Anything else was changed by the agent, and the tab asks: keep
mine, or use the agent's. Reset puts back the open page's settings but
keeps the input, and Reset all takes everything off; Apply to all gives
every clip this grade. All three are unsaved until Save grade. While the
agent works, the controls are shut and say why, and unsaved grades wait.
Closing the page with a grade unsaved asks first; the desktop app asks in
a dialog of its own (`will-prevent-unload`). With no clips, or an engine
that sends no `looks`, the tab says what it's for instead. Every "2
minutes ago" in the workspace (versions, the player) ticks each
minute (`lib/use-now.ts`).

The page's fake server (`dev/fake-grade.ts`) saves the op as the engine
would and tints the canned frame in the page, so the tab can be tried and
tested without the engine. It swaps the still's fetch only on `?fake`: the
page always loads that file, and on the real server every graded still is
the engine's. `test/colour.integration.test.ts` drives the tab on the fake
in the pinned Chrome, including three quick changes over a slow save
(`window.slowFake`), all of which must reach the saved grade. `test/colour-engine.integration.test.ts` drives it on
the real server and engine with a synthetic S-Log3 clip: input, look,
wheel, a reload, the frame two seconds in, a full render, and a grade the
scripted agent sets with `edit`.

The scopes, the curve's graph and the picture surrounds use `--viewer`,
which stays dark in every theme. The channel and hue colours, and the
white marks on a wheel's hue disc, are fixed.

## 4. Side chats

A project has any number of side chats (#664), each a tab of its own in
the side panel or the dock, and shown only in its project. Each is a thread
with `side: true`: its own copy of the edit, its own agent session and
message box, so several answer at once while the open thread's agent works,
and a question its agent asks is answered in it. S in the picker, or New
side chat in the dock's menu, asks for a new one with `newThread(project, {
side: true })`, and its tab opens once the server lists it
(`lib/use-chats.ts`). It's named by its first message; until then the tab
says Side chat.

Closing a chat's tab keeps the chat. The picker lists the project's side
chats under the kinds, the latest first, to open one again or delete it
(`shell/recent-chats.tsx`), and says once that several running at once use
the plan faster. A deleted chat's tab closes, here or in another window, and
so does a tab saved before #664, which named its project rather than a chat.
A chat waiting on an answer marks its tab, its row in the picker, and the
side panel's icon while its tab isn't open. The list on the left has no
Chat tab any more.

Both conversations use `components/conversation.tsx` for their messages and
`lib/use-items.ts` for the stream: one socket watches every thread shown.
Side chats never show in a project's thread list, in Settled or as what a
new window opens (`lib/last.ts`). A chat's draft is kept by thread outside
the view (`useDraft` in `lib/drafts.ts`), so moving it between the side
panel and the dock while a send fails doesn't lose the message (#675).

## 5. Timeline

Built in [#541](https://github.com/NirjharBhattacharjee/mockingbird/issues/541),
as a dock tab of its own. Since #663 it's part of the Video tab, under the
player, or beside it where the tab is wide (a container query).

- **The player's shape** (#667). The player is a box of the video's own
  shape (`width` from its ratio and a height of at most `min(50vh, 28rem)`),
  so a 9:16, 1:1 or 16:9 video fills it with no black sides. Until the
  video's size is known the last render's shape holds the place. The kind,
  age, Other renders and the render buttons sit beside the box where there's
  room for them (at least 10rem), and wrap under it where there isn't.
- **Empty rows.** A row with nothing on it (Text, Overlays, Sound) isn't
  drawn. With all three empty, one line says "Add text, an overlay or sound."
  The Captions row stays and says "Off" when they're off.
- **Zoom.** Ctrl (Cmd on a Mac) with the scroll wheel zooms the rows from
  1x to 32x about the pointer: the moment under it stays under it. The
  rows scroll sideways inside one box (`data-zoom` on it holds the zoom),
  so a clip's drag and a click that seeks still read the row's own
  rectangle. The wheel alone scrolls as it did.
- **A click shows what was clicked** (`lib/on-bar.ts`, #1145). The render puts
  each cut on a whole frame, up to a frame from its time on the timeline. So
  the server sends the times of a bar's first and last frames with it
  (`Bar.seen`, from the render's own `place`), and a click on a clip, a text,
  an overlay or a caption's word keeps the player between them. The clip under
  the playhead, which Colour grades and S splits, goes by those frames too
  (`Bar.shownFrom`, `lib/clip-at.ts`).
- **Keys** (`lib/keys.ts`), listed in the ? button beside "All rows"
  (`components/video/shortcuts.tsx`): it opens a small list, and Esc, a
  click elsewhere or Tab out of it closes it, with Esc giving the focus back
  to the button. The line under the rows is only for a notice about the key
  just pressed. Space plays and pauses the player, Left and
  Right step one frame (1/30 s: a timeline doesn't carry its frame rate),
  S splits the clip under the player through the same `split` hand op the
  inspector uses. While the agent works S changes nothing and a line under
  the rows says why. While a change by hand is saving, S does nothing, as
  the inspector's buttons don't (#559). The keys stay off while the person is typing in an
  input, a textarea, a select or an editable element, while a dialog or a
  menu is open, with Ctrl, Cmd, Alt or Shift held, and for Space and the
  arrows on a button, link, slider, separator, tab or the player's own
  controls, which answer them already. A clip or the rows button that a
  click left focused isn't one of those: Space and the arrows work there
  until Tab is pressed, and from then Space presses the button it's on
  (#559).

- **The same check** (`typing` and `overlayOpen` in `lib/keys.ts`) guards
  the shell's keys in `lib/layout.ts`: none fire while a dialog or a menu
  is open, and Alt+1 to 9 leave a field alone, where Option+digit types
  a character on a Mac.

## 6. Review tab

Built in [#542](https://github.com/NirjharBhattacharjee/mockingbird/issues/542),
as rows in [#666](https://github.com/NirjharBhattacharjee/mockingbird/issues/666).
`components/dock/review-tab.tsx` shows `Versions`, the same in the dock and
the side panel. It isn't called Diff, and pictures come before words (WORKSPACE.md §2).

- **What changed** is one row per thing keeping would change in the video
  (`ThreadVideo.against`): a small before and after, then the change in
  words, with a mark for its `kind`: a green plus for added, a red minus for
  removed, a yellow tilde for changed, each mixed toward the text colour so
  it reads in every theme. An added thing has no before, a removed one no
  after. A row opens to its large pictures in a wipe, or the one picture there
  is. It's the tab's first view when there's anything in it, else History.
- **History** (`components/video/review-rows.tsx`) is the versions, newest
  first, with neighbours of the same title folded into one row ("43 saves"),
  as a long run of grade saves reads (`fold` in `lib/video.ts`). A slider's moves
  make no version: only Save grade does (#661).
  A row has the mark of all its changes, its "Latest" and "In the video"
  chips, and Go back to this, which goes to its newest. It opens to that
  version's pictures and words, and a fold to each earlier save with its own
  Go back to this. While fewer than 10 rows show and there are older versions,
  the page lists the next page of them by itself, also when a page only
  lengthens the fold, up to 300 versions; Show older stays.
  With nothing to show, What changed says why: the agent's work isn't saved yet
  (`unsaved`, or `pending` while it works), the thread has no edit to keep
  (`against` absent), or, only for a comparison made, that nothing differs.
- **Keep this version** sits under both, and stays in sight however far
  the rows scroll.
- **The wipe** (`Wipe` in `components/video/compare.tsx`) is the picture
  with the before cut to the left of a handle. A press anywhere in the
  frame takes the handle there and a drag follows the pointer, with
  pointer capture and no easing. The handle is a `role="slider"` (0 to 100,
  the share of the before picture): the arrows move it 2, Shift 10, Home
  and End to either side.
- A closed row asks only for stills; a frame of the composed video (#608)
  is asked for once a row opens. `Versions` is memoised, so it doesn't
  draw again each time the player's time moves.
