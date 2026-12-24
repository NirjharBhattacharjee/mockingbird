// Letters a style's own alphabet hasn't got, from a font: which ones they are,
// the cells they cover, and those cells as lines that never lift.
import { graphemes, lerp, type Pt } from "../look.ts";

/** A letter of a script written from right to left: Arabic, Hebrew and the like. */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** The fonts mockingbird ships for scripts a computer may lack. Kana comes before Han: a Japanese text has both. */
const FONTS: [RegExp, string][] = [
  [/\p{Script=Bengali}/u, "Noto Sans Bengali"],
  [/\p{Script=Devanagari}/u, "Noto Sans Devanagari"],
  [/\p{Script=Arabic}/u, "Noto Sans Arabic"],
  [/\p{Script=Hebrew}/u, "Noto Sans Hebrew"],
  [/\p{Script=Tamil}/u, "Noto Sans Tamil"],
  [/\p{Script=Thai}/u, "Noto Sans Thai"],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, "Noto Sans JP"],
  [/\p{Script=Hangul}/u, "Noto Sans KR"],
  [/\p{Script=Han}/u, "Noto Sans SC"],
  [/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u, "Noto Color Emoji"],
];

/** The font stack for `s`: the fonts of its own scripts, or for any other text the first one's Latin. */
export function stackFor(s: string) {
  const own = FONTS.filter(([script]) => script.test(s)).map(([, name]) => name);
  if (!own.length || own[0] === "Noto Color Emoji") own.unshift("Noto Sans Bengali");
  return `${own.map((name) => `"${name}"`).join(", ")}, sans-serif`;
}

/**
 * `s` in capitals, cut into the letters `table` has a glyph for, one at a time
 * (an accent it lacks is left off), and the text between them that it hasn't,
 * in one piece: the letters of a Bangla or Hindi word join, so a font draws
 * the word whole. A space between two glyphs is a piece without either. Text
 * with Arabic or Hebrew in it is one piece, since only the font can order it.
 */
export function pieces(s: string, table: Record<string, string>) {
  if (RTL.test(s)) return [{ text: s.toUpperCase(), glyph: undefined }];
  const out: { text: string; glyph?: string }[] = [];
  for (const ch of graphemes(s.toUpperCase())) {
    const glyph = table[ch] ?? table[ch.normalize("NFD")[0] as string];
    const last = glyph || !ch.trim() ? -1 : out.findLastIndex((r) => r.text.trim());
    if (last >= 0 && !out[last]?.glyph) {
      const text = out.splice(last).map((r) => r.text);
      out.push({ text: text.join("") + ch });
    } else out.push({ text: ch, glyph });
  }
  return out;
}

/** The cells `s` covers in a font `px` cells high, as column and row from the start of its baseline, and its width. */
export function inked(s: string, px: number, weight: number): { cells: Pt[]; w: number } {
  const g = globalThis as any;
  g.__inked ??= new Map();
  const key = `${weight} ${px} ${s}`;
  const had = g.__inked.get(key);
  if (had) return had;
  const font = `${weight} ${px}px ${stackFor(s)}`;
  // Every font it needs, at once: a page draws a frame again only once, and
  // Chrome would start on the second font when the first turned out to lack a letter.
  void g.document?.fonts.load(font, s).catch(() => {});
  // The text's first letter says which way the whole of it runs.
  const direction = RTL.test(s.match(/\p{L}/u)?.[0] ?? "") ? "rtl" : "ltr";
  const probe = new OffscreenCanvas(1, 1).getContext("2d") as any;
  probe.font = font;
  const w = Math.ceil(probe.measureText(s).width);
  const wide = w + 2 * px;
  const c = new OffscreenCanvas(wide, 3 * px).getContext("2d", { willReadFrequently: true }) as any;
  c.font = font;
  c.direction = direction;
  c.textAlign = "left";
  c.fillText(s, px, 2 * px);
  const { data } = c.getImageData(0, 0, wide, 3 * px);
  const cells: Pt[] = [];
  for (let i = 0; i < wide * 3 * px; i++)
    if (data[i * 4 + 3] > 110) cells.push([(i % wide) - px, Math.floor(i / wide) - 2 * px]);
  // Drawn again once its font has loaded, so the fallback isn't kept.
  if (g.document?.fonts.status !== "loading") g.__inked.set(key, { cells, w });
  return { cells, w };
}

const cellId = (x: number, y: number) => y * 1e5 + x;
/** Where a line goes next: right comes last, so what's on the left is finished first. */
const NEXT = [
  [0, 1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [-1, -1],
  [1, 1],
  [1, -1],
  [1, 0],
] as const;

/** Everything joined to `from` that isn't in `seen` yet, as one line out along each branch and back. */
function wander(from: Pt, cells: Map<number, Pt>, seen: Set<number>): Pt[] {
  const line = [from];
  const back = [from];
  seen.add(cellId(...from));
  while (back.length) {
    const [x, y] = back.at(-1) as Pt;
    const step = NEXT.find(([i, j]) => {
      const id = cellId(x + i, y + j);
      return cells.has(id) && !seen.has(id);
    });
    if (step) {
      const to: Pt = [x + step[0], y + step[1]];
      seen.add(cellId(...to));
      back.push(to);
      line.push(to);
    } else {
      back.pop();
      if (back.length) line.push(back.at(-1) as Pt);
    }
  }
  return line;
}

/** Where a line comes up into a letter: the first foot from the left that's on the baseline, or its lowest cell. */
const foot = (part: Pt[]) => {
  const low = part.filter((c) => c[1] >= -2);
  return (low.length ? low : part).reduce((a, c) =>
    (low.length ? c[0] < a[0] || (c[0] === a[0] && c[1] > a[1]) : c[1] > a[1]) ? c : a,
  );
};

/** The cell of `part` nearest to `word`, and the one of `word` it's nearest to, looking out from `part` a ring at a time. */
function nearest(part: Pt[], word: Set<number>): [Pt, Pt] {
  const from = new Map(part.map((c) => [cellId(...c), c]));
  const ring = [...from.values()];
  // The list grows as it's walked, so what's added is looked at after all that's nearer.
  for (const c of ring) {
    const start = from.get(cellId(...c)) as Pt;
    for (const [i, j] of NEXT) {
      const to: Pt = [c[0] + i, c[1] + j];
      const id = cellId(...to);
      if (from.has(id)) continue;
      if (word.has(id)) return [start, to];
      from.set(id, start);
      ring.push(to);
    }
  }
  return [part[0] as Pt, part[0] as Pt];
}

/**
 * Lines that cover `cells` without lifting, left to right, each from a
 * foot of its letter and back. A dot or a sign over or under a letter is joined
 * to it by the shortest way; letters that stand apart get a line each.
 */
export function unbroken(cells: Pt[]): Pt[][] {
  const had = drawn.get(cells);
  if (had) return had;
  const all = new Map(cells.map((c) => [cellId(...c), c]));
  const seen = new Set<number>();
  const parts = cells
    .map((c) => (seen.has(cellId(...c)) ? [] : wander(c, all, seen)))
    .filter((p) => p.length)
    .map((p) => {
      let [x0, x1] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      for (const [x] of p) [x0, x1] = [Math.min(x0, x), Math.max(x1, x)];
      return { p, x0, x1 };
    })
    .sort((a, b) => a.x0 - b.x0);
  const words: typeof parts = [];
  // The cells of the word at hand.
  let has = new Set<number>();
  for (const part of parts) {
    const word = words.at(-1);
    if (word && part.x0 <= word.x1) {
      const [a, b] = nearest(part.p, has);
      const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      for (let i = 1; i < n; i++) {
        const c: Pt = [Math.round(lerp(a[0], b[0], i / n)), Math.round(lerp(a[1], b[1], i / n))];
        all.set(cellId(...c), c);
      }
      for (const c of part.p) word.p.push(c);
      word.x1 = Math.max(word.x1, part.x1);
    } else {
      words.push(part);
      has = new Set();
    }
    for (const c of part.p) has.add(cellId(...c));
  }
  seen.clear();
  const lines = words.map(({ p }) => wander(foot(p), all, seen));
  drawn.set(cells, lines);
  return lines;
}
/** The lines worked out so far, by the cells `inked` keeps: a title is drawn again every frame. */
const drawn = new WeakMap<Pt[], Pt[][]>();
