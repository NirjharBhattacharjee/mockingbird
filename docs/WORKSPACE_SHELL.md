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
| List (`#sidebar`) | 288 px | 220 to 480 px | a 48 px rail: unfold, New project, Open a folder, Agents |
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

**Kept.** `lib/prefs.ts` saves the layout (sizes, folded, Hide video, the
dock and its tab) as one named value. It's this browser's local storage
for now; the engine's saved settings take over behind the same `getPref`
and `setPref`.

**One editor.** `lib/editor.tsx` holds what the player, the timeline and
the versions share (where the player is, what's selected, the one change
being made) in a context around the video panel and the dock, so a part
works the same in either.

## 2. Themes, fonts and the logo

Not built yet (task 4).

## 3. Colour tab

The dock's Colour tab grades the clip under the playhead
(`components/dock/colour-tab.tsx`, the controls in `components/colour/`).
Down its left side are the video's clips, with a dot on each graded one.
Picking one moves the playhead to it. Three views share one grade:

- **Basic**: what the footage was shot in (Rec.709, S-Log3, V-Log, C-Log3,
  LogC3, Apple Log), exposure, contrast, temperature, tint and saturation,
  and the five looks as thumbnails of this frame, with a mix. Picking the
  input and a look is two clicks.
- **Wheels**: lift, gamma, gain and offset, each a colour wheel with a
  master slider and its red, green and blue as numbers.
- **Curves**: luma, red, green and blue, up to 16 points each.

Every control has a label and works from the keyboard. Sliders and wheels
follow the pointer 1:1. Shift drags finely, a double click resets, and the
arrows nudge (Shift by ten steps, Alt by a tenth). Every number can be
typed. Sliders snap to their default. On a focused curve, `[` and `]` pick
a point, the arrows move it and Delete takes it off. Its points can also be
typed as `x/y` pairs.

While a control moves, the player shows the engine's graded still in place
of the video: `GET /api/threads/<id>/still?file=…&t=…&w=640&grade=<JSON>`,
which is the clip's `Bar.still` with a width and what the grade changes
(`lib/grade.ts`). One request is out at a time. A move made while one is
out waits, and only the newest waiting move goes next, so the picture never
steps back. A failed request leaves the last picture and says so. Two
scopes beside the controls are drawn from that same still
(`lib/scopes.ts`): a waveform, an RGB parade, a vectorscope with the skin
line, or a histogram. Holding the compare button, or `\`, shows the frame
as shot.

Letting go sends one `grade` op through `POST /api/threads/<id>/edit`:
`{ video, ops: [{ op: "grade", id, grade }] }`, where `grade` holds only the
settings away from their defaults, or `null` when there are none. The
controls then take what the server saved, and they do the same when the
agent's turn ends with a grade it set. Reset puts back the open view's
settings but keeps the input. Reset all sends `null`. Apply to every clip
sends one op per clip in a single edit. While the agent works, the
controls are shut and say why. With no clips, or an engine that sends no
`looks`, the tab says what it's for instead.

The page's fake server (`dev/fake-grade.ts`) saves the op as the engine
would and tints the canned frame in the page, so the tab can be tried and
tested without the engine. `test/colour.integration.test.ts` drives it in
the pinned Chrome.

## 4. Side chat

Not built yet (task 7).

## 5. Timeline tab

Not built yet (task 8). `components/dock/timeline-tab.tsx` shows the
timeline as it is.

## 6. Review tab

Not built yet (task 9). `components/dock/review-tab.tsx` shows the
versions as they are.
