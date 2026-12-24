// A line with Arabic, Hebrew or another right-to-left script in it, a word at a
// time (#1061, #1128). Drawn letter by letter, Arabic's letters wouldn't join,
// and any of them would come out back to front.

import { canvasLike } from "./core.ts";
import { direction } from "./math.ts";

type Box = { left: number; right: number };
/** A stretch of a line in one font, as `ctx.font` has it. */
type Stretch = { text: string; font: string };
type Way = "ltr" | "rtl";

/**
 * Where each of `words` (a stretch, and its start and end in it) is on the
 * line: the browser orders them, as `fillText` does. The line is in a shadow
 * tree, out of reach of the page's own CSS, and a ruler beside it takes out
 * whatever the page is scaled by.
 */
function boxes(line: Stretch[], way: Way, gap: number, words: [number, number, number][]) {
  const host = document.createElement("div");
  host.style.cssText = "all:initial;position:absolute;left:0;top:0;visibility:hidden";
  const put = (into: Node, css: string, text = "") => {
    const el = document.createElement("span");
    el.style.cssText = `all:initial;white-space:pre;${css}`;
    el.textContent = text;
    into.appendChild(el);
    return el;
  };
  const root = host.attachShadow({ mode: "closed" });
  const ruler = put(root, "position:absolute;width:1000px;height:1px");
  const row = put(root, `position:absolute;direction:${way}`);
  const parts = line.map(({ text, font }) => {
    const el = put(row, `word-spacing:${gap}px`, text);
    el.style.font = font;
    return el.firstChild as Node;
  });
  document.body.append(host);
  try {
    const scale = ruler.getBoundingClientRect().width / 1000 || 1;
    const { left, width } = row.getBoundingClientRect();
    const range = document.createRange();
    const at = words.map(([i, start, end]): Box[] => {
      range.setStart(parts[i] as Node, start);
      range.setEnd(parts[i] as Node, end);
      return [...range.getClientRects()].map((r) => ({
        left: (r.left - left) / scale,
        right: (r.right - left) / scale,
      }));
    });
    return { width: width / scale, at };
  } finally {
    host.remove();
  }
}

/** Each box's room to be cut out in: halfway to the next one, so no letter is cut and none is there twice. */
function rooms(at: Box[][]): Box[][] {
  const all = at.flat().sort((a, b) => a.left - b.left);
  return at.map((own) =>
    own.map((box) => {
      const i = all.indexOf(box);
      const [before, after] = [all[i - 1], all[i + 1]];
      return {
        left: before ? (before.right + box.left) / 2 : -Infinity,
        right: after ? (box.right + after.left) / 2 : Infinity,
      };
    }),
  );
}

/**
 * A line in the font `ctx` has, or in stretches of several, as its words in
 * the order they're read. Each has its place from the line's left end, and
 * draws itself with its own left end at a point: cut out of the whole line, so
 * its letters and punctuation are the ones the line has. `gap` is added to
 * each space, and `way` is which way the line runs, or else its first letter says.
 */
export function rtlWords(
  ctx: any,
  text: string | Stretch[],
  { gap = 0, way }: { gap?: number; way?: Way } = {},
) {
  const line = (typeof text === "string" ? [{ text, font: ctx.font as string }] : text).map(
    (s) => ({ ...s, text: s.text.replace(/\s/g, " ") }),
  );
  const full = line.map((s) => s.text).join("");
  const dir = way ?? direction(full);
  const spans = line.flatMap((s, i) =>
    [...s.text.matchAll(/\S+/g)].map((w): [number, number, number] => [
      i,
      w.index,
      w.index + w[0].length,
    ]),
  );
  const { width, at } = boxes(line, dir, gap, spans);
  // fillText takes one font, so with several a word is cut out of the line set wholly in its own.
  const fonts = [...new Set(line.map((s) => s.font))];
  const whole = new Map(
    fonts.map((font) => {
      const same = line.map((s) => ({ ...s, font }));
      const own = fonts.length > 1 ? boxes(same, dir, gap, spans).at : at;
      return [font, { own, room: rooms(own) }];
    }),
  );
  const words = spans.map(([i, start, end], n) => {
    const { text, font } = line[i] as Stretch;
    const word = text.slice(start, end);
    const to = at[n] as Box[];
    const { own, room } = whole.get(font) as { own: Box[][]; room: Box[][] };
    const x = Math.min(...to.map((b) => b.left));
    const w = Math.max(...to.map((b) => b.right)) - x;
    const drawn = (part: Box[]) => (px: number, y: number) =>
      part.forEach((b) => {
        const k = to.indexOf(b);
        const from = own[n]?.[k];
        const cut = room[n]?.[k];
        if (from && cut) stamp(px - x + b.left - from.left, y, cut);
      });
    /** The whole line with its left end at (ox, y), all but `cut` left out: a picture, so a shadow or a blur is that part's alone. */
    const stamp = (ox: number, y: number, cut: Box) => {
      const set = (c: any) => {
        c.font = font;
        c.direction = dir;
        c.textAlign = "left";
        c.wordSpacing = `${gap}px`;
      };
      ctx.save();
      set(ctx);
      const ink = ctx.measureText(full);
      ctx.restore();
      const m = ctx.getTransform();
      const [sx, sy] = [Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)];
      if (!sx || !sy) return;
      // On whole pixels of the canvas where it isn't turned, so the letters are as sharp as fillText's.
      const flat = !m.b && !m.c && m.a > 0 && m.d > 0;
      const snap = (v: number, s: number, e: number) =>
        flat ? (Math.floor(v * s + e) - e) / s : v;
      const x0 = snap(ox + Math.max(cut.left, -ink.actualBoundingBoxLeft) - 2 / sx, sx, m.e);
      const y0 = snap(y - ink.actualBoundingBoxAscent - 2 / sy, sy, m.f);
      const x1 = ox + Math.min(cut.right, ink.actualBoundingBoxRight) + 2 / sx;
      const y1 = y + ink.actualBoundingBoxDescent + 2 / sy;
      const [cw, ch] = [Math.ceil((x1 - x0) * sx), Math.ceil((y1 - y0) * sy)];
      if (!(cw > 0 && ch > 0)) return;
      const c = canvasLike(cw, ch, 12);
      const c2 = c.getContext("2d");
      c2.reset();
      c2.setTransform(sx, 0, 0, sy, -x0 * sx, -y0 * sy);
      c2.beginPath();
      const [l, r] = [Math.max(cut.left + ox, x0 - 9), Math.min(cut.right + ox, x1 + 9)];
      c2.rect(l, y0 - 9, r - l, y1 - y0 + 18);
      c2.clip();
      set(c2);
      c2.textBaseline = ctx.textBaseline;
      c2.fillStyle = ctx.fillStyle;
      c2.fillText(full, ox, y);
      ctx.drawImage(c, x0, y0, cw / sx, ch / sy);
    };
    // The browser gives `50%` or a word with a joiner in it as several boxes side by side. Its comma
    // or bracket can stand apart, past other words: `core` is the word without that, and `loose` is that.
    const main = to.reduce((a, b) => (b.right - b.left > a.right - a.left ? b : a));
    const all = [...to].sort((a, b) => a.left - b.left);
    const apart = (k: number) => (all[k + 1]?.left ?? Infinity) - (all[k]?.right ?? -Infinity) > 1;
    let [from, till] = [all.indexOf(main), all.indexOf(main)];
    while (!apart(from - 1)) from--;
    while (!apart(till)) till++;
    const together = all.slice(from, till + 1);
    const left = Math.min(...together.map((b) => b.left));
    const core = {
      x: left,
      w: Math.max(...together.map((b) => b.right)) - left,
      draw: drawn(together),
    };
    const loose = drawn(to.filter((b) => !together.includes(b)));
    return { text: word, run: i, x, w, core, loose, draw: drawn(to) };
  });
  return { width, words, rtl: dir === "rtl" };
}
