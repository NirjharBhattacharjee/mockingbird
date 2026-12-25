# mockingbird for AI clients — motion graphics, looks and music

The `motion`, `look` and `music` tools. This was [MCP.md](./MCP.md)'s
Motion graphics, Looks and Music sections until they moved here
([#718](https://github.com/NirjharBhattacharjee/mockingbird/issues/718)); the
other tools stay there.

## Motion graphics

`motion` renders motion graphics the client writes as code, frame by frame,
and ffmpeg encodes the frames. It's mockingbird's answer to Remotion and
HyperFrames. `script` is an HTML page, rendered in a pinned headless Chrome.
(Until #169, `motion` also drew `.ts`/`.js` canvas scripts with Core
Graphics; a canvas script becomes a page with a `<canvas>`, and the
motion-graphics kit's `page()` does that wrapping.)

A page that imports `from "KIT"`, as the kit's templates do, gets the kit:
`motion` loads a copy beside the page with `"KIT"` swapped for the kit's
file URL, and deletes the copy after (#213). Leave `"KIT"` as it is. A page
that imports `from "STYLES"` gets the explainer styles (`styles.js`, built
from the motion-graphics skill's `styles/` folder) the same way.

### HTML pages

A page can import the kit `from "KIT"`, the explainer styles `from "STYLES"`
and three.js `from "THREE"` (0.187.0, shipped in the plugin, #270) with its
light and post-processing add-ons `from "THREE_ADDONS"` (#275); `motion`
fills each one in with its file. A page (`motion`, `look`, an overlay) or a `music` generator reads files only in its own folder and below, the project's `footage/` and `assets/`, the fonts' folders and the plugin's, plus the look's folder for a look board; anything else fails with an error naming the file and those folders (#312).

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
- **Fonts** come with Chrome (about 52 MB, [NOTICE.md](../NOTICE.md)), so
  text looks the same on every machine: a page can name `Inter`,
  `Charis SIL`, `JetBrains Mono`, `Noto Sans Bengali`, `Noto Sans
  Devanagari`, `Noto Sans Arabic`, `Noto Sans Hebrew`, `Noto Sans Thai`,
  `Noto Sans Tamil`, `Noto Sans SC`, `Noto Sans JP` and `Noto Sans KR`, and
  the display, hand and typewriter faces the styles use (`Anton`,
  `Bebas Neue`, `Oswald`, `Archivo Black`, `Playfair Display`,
  `Space Grotesk`, `Montserrat`, `Bangers`, `Nunito`, `Cormorant Garamond`,
  `Fraunces`, `Caveat`, `Kalam`, `VT323`, `Space Mono`, `Silkscreen`,
  `Courier Prime`, `Comic Neue`, `Arvo`), in CSS or a canvas's `font` (the
  full names), and each loads the first time text needs it. `Noto Color
  Emoji` (the COLRv1 build, 5 MB) is last in every stack, so an emoji draws
  the same everywhere. Captions use their style's font, then the Noto family
  for the script, then the emoji. Han characters are drawn in Japanese,
  Chinese or Korean shapes by the captions first: any kana makes them
  Japanese, any Hangul Korean. Han alone goes by `MOCKINGBIRD_LANGUAGE` when
  it's `ja`, `zh` or `ko`, and Chinese otherwise.
  Each family's licence file lands in `~/.mockingbird/fonts/licences/`.
- **Your own fonts**: put any `.ttf`, `.otf`, `.woff` or `.woff2` in
  `~/.mockingbird/fonts/user/` and name it after its family: `Brand
  Sans.ttf` is `"Brand Sans"`, `Brand Sans Italic.otf` its italic. As many
  as you like. `motion`'s result lists the fonts each render's text was
  drawn in, so a substitution can't hide. A project has fonts of its own too (#396): any font file in its `assets/fonts` can be a text's `font` or the captions' style's, by its file's name with or without the extension (`Brand Sans.ttf` is `Brand Sans`). A pinned family of the same name wins. `render` loads only the files that text is set in.
- **A font the page doesn't have is a warning** (#276): the first family of
  every canvas `font` and of every element with text that's drawn should be
  one of those, or one the page loads with `@font-face`. A generic family
  (`sans-serif`, `system-ui`) or a system font (`Futura`, `Helvetica Neue`)
  first draws something different on every machine, so the render finishes
  in Chrome's fallback and `motion`'s result ends with a warning naming the
  font. If a pinned font isn't downloaded, the warning says to run
  `mockingbird models pull chrome`. Captions whose style's font isn't
  downloaded are drawn in a fallback the same way, and `render`'s result
  says so, as it does for a project's font whose file has been removed since or that Chrome can't read: what was set in it is drawn in the captions' font, or the style's own. `doctor` names the missing fonts. (#276 asked for a failure; the
  user chose a warning, so a missing font degrades a render rather than
  breaking it.)
- **The page** is the size of the video, with a transparent background.
  Anything Chrome draws works: CSS, SVG, gradients, blend modes, filters,
  the fonts above or ones loaded with `@font-face`, images by relative
  path. Without `path`, a transparent page comes out over black; with
  `path`, it's laid over each frame of that video, whose sound is kept.
- **Time.** For the frame at `t` seconds, mockingbird sets every CSS
  animation, transition and Web Animation to `t`, runs the
  `requestAnimationFrame` callbacks with `performance.now()` and
  `Date.now()` frozen at `t`, and calls `mockingbird.draw(t, m)` if the page
  set one, waiting for it if it returns a promise. Animations in the
  stylesheet start at 0, so `animation-delay` times them; one that starts
  later, say when `draw` adds a class, runs from the frame it started on.
  `setTimeout` runs in real time, so nothing should be timed with it.
  `Math.random` is seeded, so a page renders the same every time.
- **Drawing the video.** With `path`, a page that sets
  `mockingbird.drawVideo = true` as it loads isn't laid over the video:
  it gets each of the video's frames as `m.video`, an `ImageBitmap`, before
  `draw` runs, and draws the whole picture itself. Several tabs draw at
  once, and each also steps through the frames other tabs capture, so its
  page sees every time; on those steps `m.video` is a blank picture, so no draw sees a
  frame ahead of its own. That's how a page zooms,
  shakes or cuts between framings of the video, puts it in a
  picture-in-picture, or blurs it behind a glass card:
  `ctx.drawImage(m.video, …)` on a `<canvas>`. ffmpeg decodes the frames
  and hands them over as JPEGs (quality 2). On an M3, 150 frames at
  1080x1920 took 2.8 to 2.9 s this way against 2.0 s laid over the video.
  A `<video>` element seeking frame by frame took about 290 ms a frame, so
  the engine doesn't use one.
- **Setup that takes time: `mockingbird.ready`** (#985). A page that awaits
  something before it can draw (a GPU device, a model, a big texture) puts all of
  it in a promise, and the first frame waits for it, up to 35 s:

  ```js
  mockingbird.ready = (async () => {
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    mockingbird.draw = (t) => { /* draw with device */ };
  })();
  ```

  If it rejects, the render fails with its message. `mockingbird.audio`,
  `drawVideo` and `everyFrame` are read once it's done. Don't wait for an
  animation frame in it: none runs until the first frame.

  A page without `ready` that hasn't set `mockingbird.draw` when it has loaded is
  waited for while it works: a request in flight, a timer due, a decode or a compile
  under way, a worker that owes an answer. The first frame comes once it has set
  `draw`, or has been quiet for 0.3 s, or after 10 s. So a module's own `await` and a
  loader's callback work without `ready`. A page with a script that never sets `draw`,
  such as one moved by CSS, starts 0.3 s later for it, or 10 s later if a worker it
  posts to never answers or its timers keep setting new ones. If `draw` still turns up
  after frame 0, the render fails, since the frames before it are blank.
- **What the result warns about.** A page is drawn all the same when it writes to
  `console.error`, when a picture or file its script asked for doesn't load, when a
  WebGL or WebGPU call fails, such as a shader that doesn't compile, when one of the three settings above is changed after the
  first frame or `everyFrame` isn't `true` or `false`, and when it has a script
  but never moved. The result of `motion` says so, and `render`'s does for an
  insert, also when the insert was drawn before.
- **Text that runs off the frame is named** (#1124), with the side and the second:
  `Text runs off the frame: "A long title" (right, from 1.2 s). If that's meant, leave it.`
  It's what's still cut once it has come to rest. A text that slides in or out, a
  ticker, and one cut by its own box aren't named. A big word meant to be cut is:
  nothing in the page tells it from a title that's too large. HTML text and a 2D
  canvas's `fillText` and `strokeText` are seen, on layers too. Text in WebGL isn't,
  nor letters drawn as shapes, as `cross-stitch`, `ascii-render` and `vector-arcade`
  draw theirs, nor a canvas drawn once beside one that moves. The page is looked at
  five times a second, which doesn't change its picture. No
  warning isn't a promise that nothing is cut: a text that was whole at rest and is
  cut later isn't named, as when a camera zooms in or it moves half out and stays,
  and a page with more than about a thousand texts at once isn't looked at
  from then on, which the answer says. Nor is text in `::before` or a shadow root
  seen, or on a layer passed on as an ImageBitmap or a pattern. `clip()` and `clip-path` aren't read, so a text one hides can be named.
- **Pages that remember, and slow pages: `mockingbird.everyFrame`** (#975), set
  as the page loads. Several tabs share a render: each draws every frame and
  keeps the ones it captures.
  - `true`: one tab draws every frame, in order, and `m.video` is the real
    picture on each. A page that keeps earlier frames of the video (a trail, an
    echo, slit-scan, feedback) needs it: without it, most of what it keeps is
    blank. Copy each frame to a canvas of your own, since `m.video` is closed
    when the next one comes. It's slower, since nothing is drawn side by side:
    3 s of a CSS page took 5.1 s against 2.5 s, and a light page can take four
    times as long.
  - `false`: a tab calls `draw` only for the frames it captures, so each frame
    is drawn once in all. It's for a page whose frames don't need the ones
    before them, and gives the same picture sooner: the 3D template took 1.9 s
    against 4.0 s. A very heavy page needs it to finish: at 2.6 s a frame, a
    1080p page failed after 60 s without it, and drew 16 frames in 41 s with it.
  - Not set, every tab draws every frame, as above.
- **`mockingbird`** is a global set before the page's own scripts run, and
  `draw`'s `m`: `width`, `height`, `fps`, `duration`, `frame`, `video` (with
  `drawVideo`) and `cues` (from
  `captions`, as `{ start, end, text }`). A page can build its captions from
  `cues` as it loads.
- **Sound:** `mockingbird.audio = [{ path, at, volume, loop, duck }]`, paths
  from the page's folder, mixed in as `render`'s `audio` is: from `at`
  seconds, at `volume`, repeated with `loop`, dropped while the video's
  speech plays with `duck`, and the whole sound brought to −14 LUFS.
- **Errors** say when they happened (`the page failed by 2.40 s (frame 72): …`,
  or while loading), end with the last 20 lines of the page's console, and save
  nothing. An uncaught error or rejected promise fails the render, as does a
  script, image or stylesheet that doesn't load (`couldn't load
  file:///…/logo.png`). Pages share code with `<script type="module">` imports.
- **Speed.** Several tabs capture frames at once, one per core up to 8. On
  an 8-core M3, 5 seconds of a title over a 1080x1920 video at 30 fps took
  2.2 to 2.6 seconds, with the sound mixed and levelled. The whole motion
  pass of a 6:28 1080p30 long-form edit took 542 s, against 777.5 s on the
  Canvas engine this replaced. The first render after a pull is slower
  (5.7 s) while macOS checks the new Chrome.
- **No network.** A page can't fetch anything from the internet. How each
  system keeps it out is in [RENDER.md](./RENDER.md).

## Looks

A look is a style written for one video (#262), so graphics aren't the same
from one video to the next. The agent reads the transcript, settles a mood
with the user and writes a module like the ones in
`plugin/skills/motion-graphics/styles/`: a default export
`{ id, name, category, make(ctx, t, m) }` whose `make` returns the ten
pieces every style draws (surface, title, label, node, box, link, store,
stat, mark, finish) and anything else the look adds. The module can
import from `"STYLES"` (every style and the helpers in `styles/look.ts`) and
from `"KIT"`. The steps are in `guide("look")`: the agent makes three deliberately different looks for each video (safe, bold, strange), each following two constraint cards drawn from the transcript and avoiding a list of default clichés, and the user picks one to refine (#268).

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

- **`ctx`** is an `OfflineAudioContext`, stereo at 48 kHz, as long as
  `duration`. The generator schedules its sound on it (oscillators, filters,
  gains, buffers it fills, convolvers, compressors) and returns, or resolves
  once it has; Chrome then renders the whole track at once. 60 s of the
  plugin's lo-fi generator takes about 6 s, most of it starting Chrome and
  levelling.
- **Make each bar when it's about to play.** A note made up front sits in
  the graph from the start, and Chrome works through every one for every
  block of sound, so a track scheduled all at once takes time that grows
  with the square of its length: 300 s of `corporate.js` took over 6
  minutes that way, 18 s bar by bar (#272). The plugin's `lib.js` has
  `soon(ctx, t, make, lead = 1)`, which runs `make` when the track is `lead`
  seconds short of `t` (with `OfflineAudioContext.suspend`); wrap each bar's
  notes in it. While Chrome renders, the page collects its garbage every
  second, so finished notes leave the graph.
- **The second argument** has `duration`, `sampleRate`, `seed`, and the
  `tempo`, `key` and `energy` the call gave, for the generator to read.
  `energy` is 0 to 1, or a curve of `[seconds, level]` points, so the music
  can build and drop with the edit's sections.
- **The same arguments make the same track.** `Math.random` is seeded from
  `seed` (default 1), so a generator can use it freely, and another seed
  makes a variation. Not the same bytes, though: Chrome adds up a node's
  inputs in an order that changes between runs, so the float rounding
  differs in the last bits (at most about 6e-8 before levelling, a few steps
  of 32768 in the WAV), never audibly.
- **The WAV** is 16-bit stereo at 48 kHz, brought to −14 LUFS with its peaks
  held under −1.5 dBTP, like everything mockingbird makes. Under speech,
  give it to `render` as `{ path, volume: 0.15, loop: true, duck: true }`.
- It runs like a `motion` page: in Chrome, which can't reach the network,
  started under the OS sandbox where there is one.

The plugin's generators are in `plugin/skills/music/generators/`, with the
instruments they share in `lib.js`: `lofi.js`, `ambient.js`,
`corporate.js`, `cinematic.js` and `electronic.js`. Each reads `tempo`,
`key` and `energy`, and energy brings its layers in as it rises. Which one
suits which video, and how to draw the curve, is in `guide("music")`.
