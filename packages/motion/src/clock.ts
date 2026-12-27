import { pageWork } from "./busy.ts";
import { gpuWatch } from "./gpu.ts";
import type { Cue } from "./index.ts";
import { offFrameWatch } from "./off-frame.ts";

/** What a page sees as the global `mockingbird`, and `draw`'s second argument. */
export type PageScene = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  frame: number;
  cues: Cue[];
};

/**
 * Put in every page before its own scripts: the clock, and `mockingbird`.
 * For frame `t` (in ms here, as the page's clocks count), `step` freezes
 * `performance.now()` and `Date.now()` at `t`, runs the animation-frame
 * callbacks, calls `mockingbird.draw`, and seeks every animation to `t`:
 * the stylesheet's from 0, one started later from when it started. Every
 * tab steps through every frame, capturing only its own, so they all see
 * the same history; `Math.random` is seeded the same in each for the same
 * reason.
 */
/** A font file a page can use by its family name: a file URL, its weights and style. */
export type PageFont = { family: string; url: string; weight: string; style: string };

/**
 * Page script defining `checkFonts(dom)` (#276). Chrome draws text whose font
 * the page doesn't have in a system font, and says nothing, so the same page
 * looks different on every machine. This records a warning in `warnings`
 * when the first family of a canvas's `font`, or with `dom` of any element
 * holding text, isn't one in `document.fonts` (a pinned font, or the page's
 * own @font-face), or is only a generic like `sans-serif`. The render goes on
 * in the fallback (degrade, don't break) and says so.
 */
export const fontCheck = `
  const fontsAsked = new Set();
  const fontsSeen = new Set();
  const warnings = new Set();
  for (const P of [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype]) {
    const d = Object.getOwnPropertyDescriptor(P, "font");
    Object.defineProperty(P, "font", { ...d, set(v) { fontsAsked.add(v); d.set.call(this, v); } });
  }
  const unquote = (s) => s.trim().replace(/^["']|["']$/g, "");
  const parsed = document.createElement("span").style;
  const firstFamily = (families) => unquote(families.split(",")[0] ?? "");
  const checkFamily = (first, where) => {
    if (!first || fontsSeen.has(first)) return;
    const have = [...new Set([...document.fonts].map((f) => unquote(f.family)))];
    // CSS matches family names whatever their case.
    const known = have.some((f) => f.toLowerCase() === first.toLowerCase());
    const hint = "Use one of the fonts the page has (" + (have.join(", ") || "none") + "), or load one with @font-face.";
    if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|emoji|math|fangsong)$/i.test(first))
      warnings.add(where + " names no font, only the generic " + first + ", which draws differently on every machine. " + hint);
    else if (!known)
      warnings.add("the font " + JSON.stringify(first) + " (" + where + ") isn't loaded, so Chrome drew a fallback in its place. If it's one of mockingbird's fonts, run \\\`mockingbird models pull chrome\\\`. " + hint);
    fontsSeen.add(first);
  };
  const checkFonts = (dom) => {
    for (const font of fontsAsked) {
      parsed.font = "";
      parsed.font = font;
      checkFamily(firstFamily(parsed.fontFamily), "a canvas's font " + JSON.stringify(font));
    }
    fontsAsked.clear();
    if (!dom || !document.body) return;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      // Only text that's drawn: not a canvas's fallback, a template or a hidden element.
      if (!n.textContent.trim() || !el || el.closest("script, style, noscript, template, canvas")) continue;
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      checkFamily(firstFamily(getComputedStyle(el).fontFamily), "<" + el.tagName.toLowerCase() + ">'s text");
    }
  };
`;

/**
 * Registers `fonts` with the page, unloaded, as @font-face rules would: each
 * loads the first time text needs it, and the frame waits for it.
 */
export const pageFonts = (fonts: PageFont[]) =>
  `for (const f of ${JSON.stringify(fonts)}) document.fonts.add(new FontFace(f.family, "url(" + JSON.stringify(f.url) + ")", { weight: f.weight, style: f.style }));`;

/** How long the first frame waits for `mockingbird.ready`, in ms: short of the 60 s a command gets. */
const READY = 35_000;

/** The script itself. `webgpu` is whether Chrome was started so that a WebGPU canvas shows. */
export function pageClock(
  scene: PageScene,
  epoch: number,
  fonts: PageFont[] = [],
  webgpu = true,
  seed = 1,
): string {
  return `(() => {
  ${pageFonts(fonts)}
  ${fontCheck}
  ${gpuWatch(webgpu)}
  ${pageWork}
  ${offFrameWatch}
  let now = 0;
  const born = new WeakMap();
  const callbacks = new Map();
  let ids = 0;
  /** What m.video is on a step this tab doesn't capture, when the page draws the video. */
  let blank = null;
  performance.now = () => now;
  Date.now = () => ${epoch} + now;
  window.requestAnimationFrame = (cb) => (callbacks.set(++ids, cb), ids);
  window.cancelAnimationFrame = (id) => callbacks.delete(id);
  // A frame given data-seed draws with that seed, whatever its own page sets (#971).
  const given = window.frameElement?.getAttribute("data-seed");
  let seed = 1;
  let state = 1;
  const useSeed = (v) => {
    const n = Number(v);
    if (!(Number.isInteger(n) && n >= 0 && n <= 4294967295))
      throw new Error("a seed has to be a whole number from 0 to 4294967295; got " + JSON.stringify(v));
    seed = n;
    state = n | 0;
  };
  useSeed(given ?? ${JSON.stringify(seed)});
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const errors = [];
  // Captured, so a script, image or stylesheet that fails to load counts too.
  addEventListener("error", (e) => {
    const el = e.target;
    if (!el || el === window || !el.tagName) return errors.push(e.message);
    const from = el.src || el.href;
    // An inline module's failed import names no file here; the element is the best clue.
    errors.push(from ? "couldn't load " + from : "a <" + el.tagName.toLowerCase() + "> or something it imports didn't load");
  }, true);
  addEventListener("unhandledrejection", (e) => errors.push(String(e.reason?.message ?? e.reason)));
  const seek = () => {
    for (const a of document.getAnimations()) {
      if (!born.has(a)) born.set(a, now);
      a.pause();
      a.currentTime = now - born.get(a);
    }
  };
  /**
   * Calls \`mockingbird.draw\` for this frame, and again while a draw started a font: a canvas
   * drawn with a font still loading keeps the fallback. Chrome starts the next font in a text's
   * list only once the one before has loaded and turned out to lack a letter, so an emoji after
   * two other fonts takes three goes (#1060). Each go again needs a font that hadn't loaded, and
   * there's at most one for each of those the page has, and one more.
   */
  const drawn = async () => {
    const waiting = () => [...document.fonts].filter((f) => f.status === "unloaded" || f.status === "loading");
    for (let left = waiting().length + 1; ; left--) {
      const before = waiting();
      offFrame.fresh();
      await m.draw(now / 1000, m);
      const started = before.filter((f) => f.status !== "unloaded");
      const added = waiting().filter((f) => f.status === "loading" && !before.includes(f));
      if (left === 0 || !(started.length + added.length)) return;
      await document.fonts.ready;
      await Promise.allSettled([...started, ...added].map((f) => f.loaded));
      offFrame.forget();
    }
  };
  const turn = (ms = 0) => new Promise((r) => later(r, ms));
  const draws = () => typeof m.draw === "function";
  /** Whether \`draw\` was there in time: by the end of a frame's own callbacks. */
  let drew = false;
  // Set by work that takes as long as it takes, which every tab is a different time into (#985).
  const late = () => {
    if (!drew && draws()) throw new Error("the page set mockingbird.draw after frames were captured, so those are blank. Put its setup in a promise the first frame waits for: mockingbird.ready = (async () => { /* load, compile */ mockingbird.draw = (t) => { /* draw */ }; })()");
  };
  /** The page's own promise for its setup, if it gave one: done, or failed, or out of time. */
  const setUp = async () => {
    if (m.ready !== undefined) {
      let done = false;
      let failed;
      let out = false;
      later(() => (out = true), ${READY});
      Promise.resolve(typeof m.ready === "function" ? m.ready() : m.ready)
        .catch((e) => (failed = new Error("mockingbird.ready failed: " + (e?.message ?? e))))
        .finally(() => (done = true));
      // The GPU may give a reason to stop waiting.
      while (!done && !gpuFailed && !out) await turn(5);
      if (out && !done)
        throw new Error("mockingbird.ready wasn't done in ${READY / 1000} s. No animation frame runs until it is, so it can't wait for one");
      if (failed) throw failed;
    }
    await turn(); // for what the page does right after
  };
  /** What's read once, before the first frame. */
  const asked = () => ({ audio: JSON.stringify(m.audio ?? null), drawVideo: m.drawVideo === true || (m.drawVideo === "given" && "given"), everyFrame: m.everyFrame });
  let read;
  /** False for a page that set \`everyFrame = false\`: draw runs only for a frame that's captured. */
  let each = true;
  const m = ${JSON.stringify(scene)};
  window.mockingbird = m;
  // Not enumerable, so a page that lists or copies m sees what it always did.
  Object.defineProperty(m, "seed", {
    get: () => seed,
    set: (v) => {
      if (given === null || given === undefined) useSeed(v);
    },
  });
  /** The clocks of the frames with their own seed, which this page's clock drives (#971). */
  let frames = [];
  // Whether the page read its cues is noted, on the top page from a frame too, so a cached
  // drawing is made again for other words only when it read them (#974).
  let cues = m.cues;
  Object.defineProperty(m, "cues", {
    enumerable: true,
    get: () => {
      try {
        top.__mockingbirdReadCues = true;
      } catch {}
      return cues;
    },
    set: (v) => (cues = v),
  });
  Object.defineProperty(window, "__mockingbird", { value: {
    // For \`settled\`, once the page has loaded. An animation frame only comes with the first frame, so it isn't work.
    async look() {
      if (document.readyState !== "complete") await new Promise((r) => addEventListener("load", r, { once: true }));
      if (draws() || m.ready !== undefined || errors.length || gpuFailed || !document.scripts.length) return "ready";
      return working() ? "busy" : "quiet";
    },
    async ready() {
      await setUp();
      await document.fonts.ready;
      checkFonts(true);
      for (const a of document.getAnimations()) born.set(a, 0);
      gpuCheck();
      read = asked();
      each = m.everyFrame !== false;
      frames = [...document.querySelectorAll("iframe[data-seed]")].map((f) => f.contentWindow?.__mockingbird).filter(Boolean);
      for (const frame of frames) {
        const { errors: failed } = await frame.ready();
        if (failed.length) throw new Error(failed[0]);
        // Shown smaller than the video, so it isn't looked at for text the video's edge cuts.
        frame.lookAway();
      }
      if (m.everyFrame !== undefined && typeof m.everyFrame !== "boolean")
        warnings.add("mockingbird.everyFrame has to be true or false, so " + JSON.stringify(m.everyFrame) + " was ignored.");
      return { ...read, errors, audio: JSON.parse(read.audio) };
    },
    // \`picture\`, a JPEG as base64, is the video's frame \`to\`. It's m.video for that
    // frame only: the frames before it, stepped through so the page sees each time, get
    // a blank picture, so no draw sees a frame ahead of its own. "blank" is that for all of them. \`shown\` is whether \`to\` is captured.
    async step(from, to, picture, shown = true) {
      let bitmap = null;
      if (picture) {
        if (m.video !== blank) m.video?.close();
        blank ??= await createImageBitmap(new ImageData(m.width, m.height));
        bitmap = picture === "blank" ? blank : await createImageBitmap(await (await fetch("data:image/jpeg;base64," + picture)).blob());
      }
      for (let f = from; f <= to; f++) {
        if (f) late();
        now = (f * 1000) / m.fps;
        m.frame = f;
        const looks = offFrame.due(now, shown);
        if (bitmap) m.video = f === to ? bitmap : blank;
        seek();
        const due = [...callbacks.values()];
        callbacks.clear();
        if (due.length) offFrame.fresh();
        for (const cb of due) cb(now);
        drew ||= draws();
        if (draws() && (each || (shown && f === to))) {
          await drawn().catch(async (e) => {
            // A lost GPU makes WebGPU calls throw before it says it's lost: that's the reason to give.
            await turn();
            gpuCheck();
            throw e;
          });
        }
        for (const frame of frames) await frame.step(f, f, "", shown && f === to);
        seek();
        // A font draw used for the first time loads now; the frame waits for it.
        await document.fonts.ready;
        checkFonts(false);
        // What it says is a hint, so it never fails a render.
        if (looks && (each || f === to)) try { offFrame.look(now); } catch {}
        this.check();
      }
    },
    // An error the page caught nowhere, from a frame or from work it left running.
    check() {
      gpuCheck();
      if (errors.length) throw new Error(errors[0]);
      // A font that failed to load would be drawn as fallback glyphs or boxes.
      for (const f of document.fonts) {
        if (f.status === "error") throw new Error("couldn't load the font " + f.family);
      }
    },
    // After the last frame: anything still running gets a turn to fail.
    async done() {
      await turn();
      checkFonts(true);
      this.check();
      late();
      for (const frame of frames) {
        const said = await frame.done();
        for (const f of said.fonts) fontsSeen.add(f);
        for (const w of said.warnings) warnings.add(w);
      }
      const last = asked();
      for (const k of Object.keys(last))
        if (last[k] !== read[k]) warnings.add("the page set mockingbird." + k + " after its first frame, when it's no longer read. Set it as the page loads, or before mockingbird.ready is done.");
      // The fonts its text was drawn in, and those it asked for and lacked (#276).
      if (offFrame.crowded()) warnings.add("This page has too many texts to check for ones that run off the frame.");
      return { fonts: [...fontsSeen].sort(), warnings: [...warnings], cut: offFrame.cut(), undrawn: !drew && document.scripts.length > 0, readCues: window.__mockingbirdReadCues === true };
    },
    // For every tab but one, when each sees every frame.
    lookAway: offFrame.off,
    // For a page in an iframe, which nothing here calls.
    gpuGone,
  } });
})();`;
}
