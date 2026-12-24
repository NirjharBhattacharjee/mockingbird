// A line with Arabic, Hebrew or another right-to-left script in it, a word at a
// time (#1061). Drawn letter by letter, Arabic's letters wouldn't join, and
// any of them would come out back to front.

import { direction } from "./math.ts";

type Box = { left: number; right: number };

/** Where each of `words`, given as its start and end in `line`, is on the line: the browser orders them, as `fillText` does. */
function boxes(font: string, line: string, words: [number, number][]): Box[][] {
  const span = document.createElement("span");
  span.style.cssText =
    "all:initial;position:absolute;left:0;top:0;white-space:pre;visibility:hidden";
  span.style.font = font;
  span.style.direction = direction(line);
  span.textContent = line;
  document.body.append(span);
  try {
    const { left } = span.getBoundingClientRect();
    const range = document.createRange();
    return words.map(([start, end]) => {
      range.setStart(span.firstChild as Node, start);
      range.setEnd(span.firstChild as Node, end);
      return [...range.getClientRects()].map((r) => ({
        left: r.left - left,
        right: r.right - left,
      }));
    });
  } finally {
    span.remove();
  }
}

/**
 * `text` in the font `ctx` has, as its words in the order they're read. Each
 * has its place from the line's left end, and draws itself with its own left
 * end at a point: the whole line, clipped to that word, so its letters and
 * punctuation are the ones the line has.
 */
export function rtlWords(ctx: any, text: string) {
  const line = text.replace(/\s/g, " ");
  const spans = [...line.matchAll(/\S+/g)].map((w): [number, number] => [
    w.index,
    w.index + w[0].length,
  ]);
  const at = boxes(ctx.font, line, spans);
  const all = at.flat().sort((a, b) => a.left - b.left);
  /** The clip round a box: halfway to the next one, so the words' clips meet and nothing is cut. */
  const room = (box: Box) => {
    const i = all.indexOf(box);
    const [before, after] = [all[i - 1], all[i + 1]];
    return {
      left: before ? (before.right + box.left) / 2 : box.left - 1e4,
      right: after ? (box.right + after.left) / 2 : box.right + 1e4,
    };
  };
  const put = () => {
    ctx.direction = direction(line);
    ctx.textAlign = "left";
  };
  ctx.save();
  put();
  const width: number = ctx.measureText(line).width;
  ctx.restore();
  const words = at.map((own) => {
    const x = Math.min(...own.map((b) => b.left));
    const w = Math.max(...own.map((b) => b.right)) - x;
    const draw = (left: number, y: number) => {
      ctx.save();
      put();
      ctx.beginPath();
      for (const b of own.map(room)) ctx.rect(left - x + b.left, y - 1e4, b.right - b.left, 2e4);
      ctx.clip();
      ctx.fillText(line, left - x, y);
      ctx.restore();
    };
    return { x, w, draw };
  });
  return { width, words };
}
