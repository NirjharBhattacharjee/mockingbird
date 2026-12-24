// Keeps a title that has no size of its own inside the frame: it shrinks to
// SMALLEST, then wraps. Every style letters its title its own way, so its
// width isn't worked out here but seen: the style draws the finished title on
// a spare canvas with room round the frame, and the ink is measured.
import { clamp, frame, graphemes, type Look, len, type Style } from "../look.ts";

/** The smallest a title shrinks to before it wraps, in units: a pixel at 1080 on the short side. */
export const SMALLEST = 36;
/** Where a style's paper or screen starts and ends across the frame, and its foot, if that's inside it: a title there would be cut, or leave it. */
const EDGES: Record<string, [number, number, number?]> = {
  chalkboard: [0.015, 0.985],
  "cross-stitch": [0.12, 0.88],
  "crt-terminal": [0.04, 0.96],
  "etch-sketch": [0.04, 0.95],
  gameboy: [0.14, 0.86, 0.87],
  "mac-1bit": [0.04, 0.96],
  "ms-paint": [0.06, 0.975],
  "napkin-sketch": [0.025, 0.97],
  win95: [0, 0.98],
};
/** A letter's share of the time before the next line starts, in seconds. */
const PACE = 0.025;
/** Long after every entrance has ended. */
const SETTLED = 1000;

type Options = NonNullable<Parameters<Look["title"]>[1]>;
/** What a title covers, in pixels from the frame's top left corner. */
export type Box = { left: number; right: number; top: number; bottom: number };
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

/** `words` as `n` lines of about the same length, in letters. */
function split(words: string[], n: number): string[] {
  const lines: string[] = [];
  let rest = words;
  for (let k = n; k > 1; k--) {
    const all = rest.reduce((sum, w) => sum + len(w), 0);
    let [i, had] = [0, 0];
    // A word goes on the line it's more than half inside.
    while (i < rest.length - k + 1 && (i === 0 || had + len(rest[i] as string) / 2 < all / k))
      had += len(rest[i++] as string);
    lines.push(rest.slice(0, i).join(""));
    rest = rest.slice(i);
  }
  return [...lines, rest.join("")].map((l) => l.trim());
}

/** `text` in the pieces a line may end after: its words, and in a script without spaces what counts as one. */
const pieces = (text: string) =>
  text
    .split(/(?<=\s)/u)
    .flatMap((w) =>
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(w)
        ? [...new Intl.Segmenter("ja", { granularity: "word" }).segment(w)].map((s) => s.segment)
        : [w],
    );

function fit(style: Style, m: any, text: string, o: Options): Fit {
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
  // It leaves as much room on the far side as it has where it was put.
  const room = side === "left" ? own.left - lo : side === "right" ? hi - own.right : 0.04 * W;
  const pad = clamp(room, 0, 0.08 * W);
  const fits = (s: string, size?: number) => inside(box(s, { size }), pad);
  // A style whose own size is smaller still wraps at that.
  const least = box(text, { size: SMALLEST });
  const small = least && least.right - least.left < own.right - own.left ? SMALLEST : undefined;
  if (small && fits(text, small)) {
    let [ok, over] = [small, 200];
    while (over - ok > 1) {
      const size = Math.floor((ok + over) / 2);
      if (fits(text, size)) ok = size;
      else over = size;
    }
    return { ...alone, size: ok };
  }
  let words = pieces(text);
  // A word too long for a line by itself is broken, between letters.
  if (!words.every((w) => fits(w.trim(), small)))
    words = words.flatMap((w) => (fits(w.trim(), small) ? [w] : graphemes(w)));
  // The fewest lines it takes, then as even as they'll go.
  const full: string[] = [];
  for (const w of words) {
    const more = `${full.at(-1) ?? ""}${w}`;
    if (full.length && fits(more.trim(), small)) full[full.length - 1] = more;
    else full.push(w);
  }
  const even = split(words, full.length);
  const lines = even.every((l) => fits(l, small)) ? even : full.map((l) => l.trim());
  // How tall a line is, and what a step of `y` comes to, which in a style with a screen isn't the frame's height.
  const word = words.reduce((a, w) => (len(w) > len(a) ? w : a)).trim();
  const one = (y?: number) => box(word, { size: small, line: [1, 2], ...(y && { y }) });
  const [there, quarter, half] = [one(), one(0.25), one(0.5)];
  if (!there || !quarter || !half) return { ...alone, size: small };
  const down = (half.bottom - quarter.bottom) / 0.25 || H;
  const top = o.y ?? 0.5 - (half.bottom - there.bottom) / down;
  // Something that hangs from the top of the frame is as tall as what's under its middle, twice.
  const tall = there.top > 0 ? there.bottom - there.top : 2 * (there.bottom - top * down);
  const step = Math.max(tall + 12 * u, 1.2 * SMALLEST * u) / down;
  // Near the foot of the frame it's moved up, so its last line shows.
  const under = (there.bottom - foot * H) / down + (lines.length - 1) * step;
  const y = under > 0 ? Math.max(top - under, Math.min(top, top - there.top / down)) : top;
  return { lines, size: small, y, step };
}

/** `look`, with a title that stays in the frame. */
export function fitted(style: Style, look: Look, t: number, m: any): Look {
  const { title } = look;
  return {
    ...look,
    title(text, o = {}) {
      if (o.size !== undefined || t < (o.at ?? 0)) return title(text, o);
      const g = globalThis as any;
      g.__fitted ??= new Map();
      const key = JSON.stringify([style.id, m.width, m.height, text, o.x, o.y, o.align]);
      let f: Fit | undefined = g.__fitted.get(key);
      if (!f) {
        f = fit(style, m, text, o);
        // Measured again once its font has loaded, so the fallback's width isn't kept.
        const loading = [...(g.document?.fonts ?? [])].some(
          (font: any) => font.status === "loading",
        );
        if (!loading) g.__fitted.set(key, f);
      }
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
          line: [i, f.lines.length],
        });
        at += dur ?? PACE * len(line);
      }
    },
  };
}
