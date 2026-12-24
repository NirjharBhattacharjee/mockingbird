// Keeps a title that has no size of its own inside the frame, in letters as
// large as fit: on one line if it hardly shrinks, or else on two or three, and
// on more only to stay readable. It never goes below SMALLEST. Every style letters its title its own way, so its
// width isn't worked out here but seen: the style draws the finished title on
// a spare canvas with room round the frame, and the ink is measured.
import { clamp, frame, graphemes, type Look, len, type Style } from "../look.ts";

/** The smallest a title shrinks to, in units: a pixel at 1080 on the short side. */
export const SMALLEST = 36;
/** Where a style's paper or screen starts and ends across the frame, and its foot, if that's inside it: a title there would be cut, or leave it. */
const EDGES: Record<string, [number, number, number?]> = {
  "botanical-plate": [0.03, 0.97],
  chalkboard: [0.015, 0.985],
  "cross-stitch": [0.12, 0.88],
  "crt-terminal": [0.04, 0.96],
  "etch-sketch": [0.04, 0.95, 0.87],
  gameboy: [0.14, 0.86, 0.83],
  "mac-1bit": [0.04, 0.96],
  "ms-paint": [0.06, 0.975, 0.81],
  "napkin-sketch": [0.025, 0.97],
  "pixel-16bit": [0, 1, 0.92],
  win95: [0, 0.98],
};
/** Where what a style draws under its own title starts, down the frame. */
const UNDER: Record<string, number> = { newsprint: 0.175, "screenprint-grid": 0.19 };
/** Where what it draws beside its title starts: a place across the frame, less so many units. */
const BESIDE: Record<string, [number, number]> = {
  bauhaus: [0.84, 12],
  "flat-space": [0.88, 40],
  "swiss-grid": [0.9, 96],
  "ukiyo-e": [0.93, 64],
};
/** On one line it keeps this much of the style's own size, or it goes on more. */
const ALONE = 0.75;
/** Letters this near the style's own size are large enough; another line has to make them this much larger. */
const ENOUGH = 0.9;
const MORE = 1.15;
/** Smaller than this, in units, another line is better: a second one, or a fourth. */
const READABLE = 48;
/** The most of the frame's height a title takes. */
const TALL = 0.4;
/** From one line to the next, in heights of the letters, for a style without a box round them. */
const LEADING = 1.2;
/** A letter's share of the time before the next line starts, in seconds. */
const PACE = 0.025;
/** Long after every entrance has ended. */
const SETTLED = 1000;

type Options = NonNullable<Parameters<Look["title"]>[1]>;
/** What a title covers, in pixels from the frame's top left corner. */
export type Box = { left: number; right: number; top: number; bottom: number };
/** Which line of a wrapped title this is, all of its lines, and how far apart they are in `y`. */
export type Line = [i: number, all: string[], step: number];
/** The title as it's drawn: its lines, their size if it isn't the style's own, and how far apart they are. */
type Fit = { lines: string[]; size?: number; y: number; step: number };

/**
 * Where the title `style` draws ends up, whatever it draws it with; `null` if
 * nothing shows. It's drawn small, a quarter of a 1080p frame, since a big
 * canvas takes a tenth of a second to read back; `exact` draws it full size.
 */
function seen(style: Style, m: any, text: string, o: Options, exact = false): Box | null {
  const { W, H } = frame(m);
  const q = exact ? 1 : Math.min(1, 270 / Math.min(W, H));
  const [w, h] = [Math.ceil(3 * W * q), Math.ceil(2 * H * q)];
  const c = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true }) as any;
  const look = style.make(c, SETTLED, m);
  if (look.titleBox) return look.titleBox(text, o);
  // A shadow or a glow may run on past the frame, and a canvas doesn't shrink them.
  Object.defineProperty(c, "shadowColor", { set() {} });
  c.scale(q, q);
  c.translate(W, H / 2);
  look.title(text, o);
  const ink = new Uint32Array(c.getImageData(0, 0, w, h).data.buffer);
  // Drawn small, a thin line is faint.
  const faint = exact ? 128 : 40;
  let [x0, x1, y0, y1] = [w, 0, h, 0];
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++)
      if ((ink[i] as number) >>> 24 >= faint) {
        if (x < x0) x0 = x;
        if (x >= x1) x1 = x + 1;
        if (y < y0) y0 = y;
        y1 = y + 1;
      }
  if (!x1) return null;
  return { left: x0 / q - W, right: x1 / q - W, top: y0 / q - H / 2, bottom: y1 / q - H / 2 };
}

/** `words` as `n` lines of about the same length: the break with the least left over. */
function split(words: string[], n: number): string[] {
  const c = new OffscreenCanvas(1, 1).getContext("2d") as any;
  c.font = '700 100px "Inter", sans-serif';
  const upTo = [0];
  for (const w of words) upTo.push((upTo.at(-1) as number) + c.measureText(w).width);
  // For the first `i` words on `k` lines: the sum of the lines' lengths squared, and where the last one starts.
  let best = upTo.map((x) => ({ cost: x * x, from: [0] }));
  for (let k = 2; k <= n; k++)
    best = upTo.map((x, i) => {
      let least = { cost: Number.POSITIVE_INFINITY, from: [0] };
      for (let j = k - 1; j < i; j++) {
        const { cost, from } = best[j] as typeof least;
        const all = cost + (x - (upTo[j] as number)) ** 2;
        if (all < least.cost) least = { cost: all, from: [...from, j] };
      }
      return least;
    });
  const { from } = best[words.length] as { from: number[] };
  return from.map((a, k) =>
    words
      .slice(a, from[k + 1])
      .join("")
      .trim(),
  );
}

/** `text` in the pieces a line may end after: its words, and in a script without spaces what counts as one. */
const pieces = (text: string) =>
  joined(
    text
      .split(/(?<=\s)/u)
      .flatMap((w) =>
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(w)
          ? [...new Intl.Segmenter("ja", { granularity: "word" }).segment(w)].map((s) => s.segment)
          : [w],
      ),
  );

/** A line never starts with a closing mark, or ends on an opening one. */
const joined = (words: string[]) =>
  words.reduce<string[]>((all, w) => {
    const last = all.at(-1);
    if (last && (/^[\p{Pe}\p{Pf}、。，．！？：；…‥・ー]/u.test(w) || /[\p{Ps}\p{Pi}]$/u.test(last)))
      all[all.length - 1] = last + w;
    else all.push(w);
    return all;
  }, []);

function fit(style: Style, m: any, text: string, o: Options): Fit {
  // One that fits on a line where the style puts a title is left alone wherever it's put, so it can
  // slide or drop in whole. Its layout there also serves one that its own place has no room for.
  const home =
    o.x === undefined && o.y === undefined && o.align === undefined
      ? undefined
      : kept(style, m, text, { ...o, x: undefined, y: undefined, align: undefined });
  if (home && !home.lines[1] && !home.size) return home;
  /** The style's own layout, where this title was put. */
  const asAtHome = () => home && { ...home, y: o.y ?? home.y };
  const { W, H, u } = frame(m);
  const [from, to, foot = 0.96] = EDGES[style.id] ?? [0, 1];
  const [lo, hi] = [from * W, to * W];
  const box = (s: string, more: Options = {}) => seen(style, m, s, { ...o, at: 0, ...more });
  let own = box(text);
  const alone: Fit = { lines: [text], y: 0, step: 0 };
  // The edge it's aligned to is where it was put, whatever its size.
  // A window's title bar starts at the left, whatever's asked.
  const side = style.id === "win95" ? "left" : (o.align ?? "left");
  const inside = (b: Box | null, pad = 0) =>
    !b ||
    ((side === "left" || b.left >= lo + pad) &&
      (side === "right" || b.right <= hi - pad) &&
      b.top >= 0);
  // One that ends about at the edge is looked at again full size: a title that fits isn't touched.
  if (own && !inside(own) && inside(own, -0.03 * W))
    own = seen(style, m, text, { ...o, at: 0 }, true);
  if (!own || inside(own)) return alone;
  // It leaves as much room on the far side as it has where it was put, or in the middle as the style's own title has.
  const usual = side === "center" && box(text, { x: undefined, align: "left" });
  const margin = usual ? usual.left - lo : side === "right" ? hi - own.right : own.left - lo;
  const pad = clamp(margin, 0, 0.08 * W);
  const own_place = o.x === undefined && o.y === undefined;
  const [across, units] = (own_place && BESIDE[style.id]) || [2, 0];
  const fits = (s: string, more?: Options) => {
    const b = box(s, more);
    // The first of a few lines is moved down if it leaves the top, below.
    if (b && more?.line) b.top = 0;
    return inside(b, pad) && (b?.right ?? 0) <= across * W - units * u;
  };
  const wide = (b: Box | null) => (b ? b.right - b.left : 0);
  // Its own size in units, from how much wider it is there than at the smallest, in a few letters
  // so they don't end off the canvas. One that's no wider can't be shrunk.
  const some = graphemes(text).slice(0, 12).join("");
  const line: Line = [0, [some], 0];
  const scale = wide(box(some, { line })) / (wide(box(some, { line, size: SMALLEST })) || 1);
  const full = scale * SMALLEST;
  const fixed = scale <= 1;
  /** The largest size, up to its own, that every line fits across the frame at; 0 if none does. */
  const largest = (lines: string[]) => {
    const at = (size?: number) =>
      lines.every((l) => fits(l, { size, ...(lines.length > 1 && { line: [0, [l], 0] }) }));
    if (at()) return full;
    if (fixed || !at(SMALLEST)) return 0;
    let [ok, over] = [SMALLEST, Math.ceil(full)];
    while (over - ok > 1) {
      const size = Math.floor((ok + over) / 2);
      if (at(size)) ok = size;
      else over = size;
    }
    return ok;
  };
  const one = largest([text]);
  const enough = ENOUGH * full;
  if (one >= Math.min(enough, Math.max(ALONE * full, READABLE)))
    return { ...alone, size: one < full ? one : undefined };
  let words = pieces(text);
  // A word too long for a line by itself is broken, between letters, but never for where it stands.
  if (!words.every((w) => largest([w.trim(), ""])))
    if (home) return asAtHome() as Fit;
    else words = words.flatMap((w) => (largest([w.trim(), ""]) ? [w] : graphemes(w)));

  // What a step of `y` comes to, which in a style with a screen isn't the frame's height.
  const word = words.reduce((a, w) => (len(w) > len(a) ? w : a)).trim();
  const probe = (more: Options) => box(word, { line: [1, ["", word], 0], ...more });
  const [there, quarter, half] = [probe({}), probe({ y: 0.25 }), probe({ y: 0.5 })];
  if (!there || !quarter || !half) return { ...alone, size: one || undefined };
  const down = (half.bottom - quarter.bottom) / 0.25 || H;
  const top = o.y ?? 0.5 - (half.bottom - there.bottom) / down;
  /** How tall a line is at `size`. What hangs from the top of the frame is as tall as what's under its middle, twice. */
  const tall = (size: number) => {
    const b = (size < full && probe({ size })) || there;
    return b.top > 0 ? b.bottom - b.top : 2 * (b.bottom - top * down);
  };
  /** From one line to the next, at `size`. */
  const step = (size: number) => Math.max(tall(size) + 0.2 * size * u, LEADING * size * u);
  // As much of the frame as it may take: to what the style draws under a title, if it's where the style puts it.
  const under = o.y === undefined ? UNDER[style.id] : undefined;
  const room = under ? under * H - there.top : TALL * H;
  let best = { lines: [text], size: one };
  for (let n = 2; n <= words.length; n++) {
    // More than three only when three can't be read.
    if (best.size >= (n > 3 ? Math.min(READABLE, enough) : enough)) break;
    const lines = split(words, n);
    const size = largest(lines);
    if (!size) continue;
    const high = (n - 1) * step(size) + tall(size);
    const held =
      fixed || high <= room ? size : Math.max(Math.floor((size * room) / high), SMALLEST);
    if (held > best.size * MORE) best = { lines, size: held };
    // Once the height is what limits the size, more lines only make it smaller.
    if (held < size) break;
  }
  const { lines, size } = best;
  const tooTall = lines[1] && (lines.length - 1) * step(size) + tall(size) > room;
  if (home && (!size || tooTall)) return asAtHome() as Fit;
  if (!lines[1]) return { ...alone, size: size || undefined };
  const apart = step(size);
  const held = size < full ? size : undefined;
  // Near the foot of the frame it's moved up, so its last line shows; one that leans out at the top, down.
  const over = there.bottom + (lines.length - 1) * apart - foot * H;
  const y = over > 0 ? Math.max(top - over / down, Math.min(top, top - there.top / down)) : top;
  const first = box(lines[0] as string, { size: held, y, line: [0, lines, 0] });
  const out = first && there.top > 0 && first.top < 0 ? 0.02 * H - first.top : 0;
  return { lines, size: held, y: y + out / down, step: apart / down };
}

/** `fit`, once for each title and place. */
function kept(style: Style, m: any, text: string, o: Options): Fit {
  const g = globalThis as any;
  g.__fitted ??= new Map();
  const key = JSON.stringify([style.id, m.width, m.height, text, o.x, o.y, o.align]);
  let f: Fit | undefined = g.__fitted.get(key);
  if (!f) {
    f = fit(style, m, text, o);
    // Measured again once its font has loaded, so the fallback's width isn't kept.
    const loading = [...(g.document?.fonts ?? [])].some((font: any) => font.status === "loading");
    if (!loading) g.__fitted.set(key, f);
  }
  return f;
}

/** `look`, with a title that stays in the frame. */
export function fitted(style: Style, look: Look, t: number, m: any): Look {
  const { title } = look;
  return {
    ...look,
    title(text, o = {}) {
      if (o.size !== undefined || t < (o.at ?? 0)) return title(text, o);
      const f = kept(style, m, text, o);
      if (f.lines.length === 1) return title(text, f.size ? { ...o, size: f.size } : o);
      let at = o.at ?? 0;
      const all = len(text);
      for (const [i, line] of f.lines.entries()) {
        const dur = o.dur && (o.dur * len(line)) / all;
        title(line, {
          ...o,
          size: f.size,
          y: f.y + i * f.step,
          at,
          dur,
          line: [i, f.lines, f.step],
        });
        at += dur ?? PACE * len(line);
      }
    },
  };
}
