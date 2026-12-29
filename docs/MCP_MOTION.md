# mockingbird for AI clients — motion graphics, looks and music

The `motion`, `look` and `music` tools. This was [MCP.md](./MCP.md)'s
Motion graphics, Looks and Music sections until they moved here
([#718](https://github.com/NirjharBhattacharjee/mockingbird/issues/718)); the
other tools stay there.

## Motion graphics

`motion` draws an HTML page frame by frame in a pinned headless Chrome, and
ffmpeg encodes the frames. The tool's own text says what a page can do and how
its time works, and `guide("motion-graphics")` covers the kit, its templates and
how to write a page. This is what neither says.

### Seeds and moments

- **Seed.** `Math.random` on a page starts from `seed` (default 1), so the same
  call draws the same frames. A page fixes its own with `mockingbird.seed = 7`,
  set before it draws a number.
- **Six seeds at once.** Copy
  `plugin/skills/motion-graphics/templates/sheet.html` beside the page, put the
  page's file name in its six frames and render it. A `<iframe data-seed="N">`
  runs on the same clock as the page around it, at the video's size, with that
  seed even if it sets another. It gets no video, captions or sound.
- **`start`** saves a page with no video from that second on, to check a moment
  without capturing what's before it. The page's sounds are left out.

### HTML pages

A page can import the kit `from "KIT"`, the explainer styles `from "STYLES"`
and three.js `from "THREE"` (0.187.0, shipped in the plugin, #270) with its
light and post-processing add-ons `from "THREE_ADDONS"` (#275). Leave those
names as they are: `motion`
fills each one in with its file, and in an import map too, so a file beside the page that imports `three` gets that copy (#967). A page (`motion`, `look`, an overlay) or a `music` generator reads files only in its own folder and below, the project's `footage/` and `assets/`, the fonts' folders and the plugin's, plus the look's folder for a look board; anything else fails with an error naming the file and those folders (#312).

**The GPU** (#270, #984). On macOS every page's WebGL and WebGPU is drawn on the
GPU (WebGL through ANGLE on Metal), whoever wrote the code and wherever the page
is shown: `motion`, a `look` board or an insert in a project. CSS and 2D
canvases stay in software, so a page without 3D has the pixels it always had.
Without a GPU, WebGL falls back to Chrome's software renderer, and WebGPU isn't
there. On Linux and Windows, WebGL is drawn in software.

- On an M3, half a second of a hand-written WebGL page at 1280x720 took 0.8 s,
  against 8.0 s in software. 10 s of a lit, shadowed 1920x1080 three.js scene
  with footage as a texture took 33.4 s, against 199 s.
- **WebGPU** needs Chrome started another way, so the first time a page asks for
  a WebGPU canvas, the render starts over (about 0.3 s). That page's CSS and
  text are put together on the GPU too, so edges and blurs can come out slightly
  different from a page without WebGPU.
- **If the GPU gives up** (its process dies, or it drops the page's context
  because a frame asked for too much), the render fails and says so.
- **Draw on the page, not in a worker.** A worker's picture reaches the page
  late, so its frames can be wrong or blank. The result warns about it.

```html
<!-- title.html -->
<style>
  body { margin: 0; font-family: system-ui; }
  .title {
    position: absolute; left: 140px; top: 235px; width: 800px; height: 190px;
    display: grid; place-items: center; border-radius: 36px;
    background: #FFD500; color: #111; font-weight: 900; font-size: 92px;
    animation: pop 0.9s 0.1s cubic-bezier(0.34, 1.56, 0.64, 1) both;
  }
  @keyframes pop { from { transform: scale(0.6); opacity: 0; } }
</style>
<div class="title">3 MISTAKES</div>
<script>mockingbird.audio = [{ path: "whoosh.wav", at: 0.1 }];</script>
```

- **Chrome** is chrome-headless-shell, one pinned version, so a page renders
  the same on every Mac. `mockingbird models pull chrome` downloads it
  (about 100 MB) into `~/.mockingbird/bin/` and checks its sha256;
  `MOCKINGBIRD_CHROME=/path` uses another build instead. Without either,
  `motion` says so and does nothing.
- **Fonts** come with Chrome (about 52 MB, [NOTICE.md](../NOTICE.md)), and each
  family's licence file lands in `~/.mockingbird/fonts/licences/`. Besides the
  families the playbook lists, there's `Noto Sans` for nine scripts: `Bengali`,
  `Devanagari`, `Arabic`, `Hebrew`, `Thai`, `Tamil`, `SC`, `JP` and `KR`, as in
  `Noto Sans Tamil`. Captions use their style's font, then the Noto family for
  the script, then the emoji. Their Han characters are drawn in Japanese shapes
  if there's any kana and Korean if there's any Hangul. Han alone goes by
  `MOCKINGBIRD_LANGUAGE` when it's `ja`, `zh` or `ko`, and is Chinese otherwise.
- **Your own fonts**: put any `.ttf`, `.otf`, `.woff` or `.woff2` in
  `~/.mockingbird/fonts/user/` and name it after its family: `Brand
  Sans.ttf` is `"Brand Sans"`, `Brand Sans Italic.otf` its italic. A font in a
  project's `assets/fonts` can be a text's or the captions', by its file's name
  (#396). A pinned family of the same name wins.
- **A missing font is a warning, not a failure** (#276). The issue asked for a
  failure; the user chose a warning, so a missing font degrades a render rather
  than breaking it. The text is drawn in a fallback, and the result of `motion`
  or `render` names the font.
- **Drawing the video** (`drawVideo`). Several tabs draw at once, and each also
  steps through the frames other tabs capture. On those `m.video` is a blank
  picture, so no draw sees a frame ahead of its own. On an M3, 150 frames at
  1080x1920 took 2.8 to 2.9 s this way against 2.0 s laid over the video. A
  `<video>` element seeking frame by frame took about 290 ms a frame, so the
  engine doesn't use one.
- **Drawing the footage in a project** (#978). An insert's page that sets
  `drawVideo = true` gets the picture under it as `m.video`: the clips and the
  inserts laid before it, as `render` shows them, in a draft at half the size. The
  page keeps its transparency and goes back over the same stretch. After a trim
  hid its start, `m.video` is blank on the frames it steps through unseen. The kit's
  `page()` sets `drawVideo` to `"given"` instead, which takes the video `motion`
  gives it and asks for none, so a kit title in a project stays see-through.
- **Setup that takes time** (`mockingbird.ready`, #985). `mockingbird.audio`,
  `drawVideo` and `everyFrame` are read once it's done. Don't wait for an
  animation frame in it: none runs until the first frame. A page without `ready`
  that hasn't set `draw` when it has loaded is waited for while it's busy, for
  10 s at most (`packages/motion/src/busy.ts`). If `draw` still turns up after
  frame 0, the render fails, since the frames before it are blank.
- **What the result warns about**: something written to `console.error`, a picture
  or file the script asked for that didn't load, a WebGL or WebGPU call that
  failed, one of the three settings above changed after the first frame, and a page
  with a script that never moved. `render` says so for an insert too, also when
  it was drawn before.
- **Text that runs off the frame is named** (#1124), with the side and the second,
  if it's still cut once it has come to rest. A big word meant to be cut is named
  too: nothing in the page tells it from a title that's too large. No warning
  isn't a promise that nothing is cut. Not seen: text in WebGL, letters drawn as
  shapes (`cross-stitch`, `ascii-render` and `vector-arcade` draw theirs so),
  `::before`, a shadow root, a canvas drawn once beside one that moves, and
  text that was whole at rest and is cut later. `clip()` and `clip-path` aren't
  read, so a text one hides can be named. A page with more than about a thousand
  texts at once isn't looked at from then on, and the answer says so.
- **`mockingbird.everyFrame`** (#975), measured. `true` draws in one tab: 3 s of a
  CSS page took 5.1 s against 2.5 s, and a light page can take four times as
  long. `false` draws each frame once in all: the 3D template took 1.9 s
  against 4.0 s, and a 1080p page at 2.6 s a frame drew 16 frames in 41 s, where
  without it the render failed after 60 s.
- **Speed.** Tabs capture at once, one per core up to 8, or as many as fit when a
  large picture would take Chrome and ffmpeg past a third of the computer's
  memory, 4 GB at most (#1357): a 4K page over a video gets four with 16 GB and one
  with 8 GB. A page drawn with WebGL or WebGPU gets four at most, since more took
  memory and no less time. Each ffmpeg is held to a few threads: with one or more a
  core, 4K over a video took 0.9 GB more and as long. And a tab cleans up every 30
  frames it draws, as Chrome keeps what a frame is done with: 30 s over a 1080p
  video reached 2.8 GB and was still climbing, and now stays at 2. On an 8-core M3, 5 s of
  a title over a 1080x1920 video at 30 fps took 2.2 to 2.6 s, with the sound
  mixed and levelled, and the whole motion pass of a 6:28 1080p30 edit 542 s.
  The first render after a pull is slower (5.7 s) while macOS checks the new
  Chrome.
- **No network.** A page can't fetch anything from the internet. How each
  system keeps it out is in [RENDER.md](./RENDER.md).

## Looks

A look is a style written for one video (#262), for when its graphics should
belong together. `guide("look")` covers making one. It sets no number of looks and
forbids none (#966).

`look(file, page, path, duration, board, size, out)` builds the module with Bun into
`<name>.look.js` beside it, with what it imports bundled in. A mistake comes back as
`file:line:column` with the line. It then draws the board in Chrome the way `motion` does. The board is the
agent's own `page`, which imports the look `from "LOOK"` and shows the
video's real content, drawn over `path` if one is given. Without a `page`, it's
`plugin/skills/motion-graphics/templates/look-board.html`: an 8.5 s storyboard of `board`, which is
`{ title, points: [up to three labels], stat: { value, unit, label } }`, with the limits in its schema (60, 24, 4 and 24 characters), and a look missing one of the ten pieces is told which,
default `size` 1920x1080. It saves `<name>-board-N.mp4` (or `out`) and
`…-sheet.jpg`, a 4x3 contact sheet. Pages for the edit import the
built module by its path from the page's folder (`./look.look.js` beside it), so they still draw when the folder is copied or moved (#866). On an M-series Mac, a test
look's board drew in 3.6 s at 1280x720.

A draft with graphics needs no approved look. A final render needs the user's
yes once a project (#964): see `look` in [MCP_PROJECTS.md](./MCP_PROJECTS.md).

## Music

`music` makes background music from code, so there are no samples to
license. `script` is a generator, a JavaScript module:

```js
// drone.js
export default function (ctx, { duration, tempo = 80, key, energy, seed }) {
  const o = ctx.createOscillator();
  o.frequency.value = 110;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, 0);
  g.gain.linearRampToValueAtTime(0.3, 2);
  o.connect(g).connect(ctx.destination);
  o.start(0);
}
```

- 60 s of the plugin's lo-fi generator takes about 6 s, most of it starting
  Chrome and levelling.
- **Make each bar when it's about to play.** A note made up front sits in
  the graph from the start, and Chrome works through every one for every
  block of sound, so a track scheduled all at once takes time that grows
  with the square of its length: 300 s of `corporate.js` took over 6
  minutes that way, 18 s bar by bar (#272). The plugin's `lib.js` has
  `soon(ctx, t, make, lead = 1)`, which runs `make` when the track is `lead`
  seconds short of `t` (with `OfflineAudioContext.suspend`); wrap each bar's
  notes in it. While Chrome renders, the page collects its garbage every
  second, so finished notes leave the graph.

The tool's text says what `ctx` and the second argument hold, and
`guide("music")` which generator suits which video and how to draw its energy.
