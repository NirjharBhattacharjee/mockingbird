import type { Area, Bar, HandOp, Timeline } from "@mockingbird/wire";

/**
 * What can be selected and moved in the picture itself (#387): where each
 * thing is, and a drag as the edit tool's operation. Pure, like `hand.ts`,
 * so the arithmetic is tested without a browser. A drag that can't be made,
 * or ends where it began, gives no operations.
 */

/** A text, an overlay or the captions, and the part of the picture it takes. */
export type Mark = {
  kind: "text" | "overlay" | "captions";
  id: string;
  label: string;
  /**
   * Where it is. A text's or the captions' band can reach past the top or the
   * bottom, since its middle is the text's own: `inside` is where it's drawn.
   */
  area: Area;
};

/** What a drag takes hold of: the whole thing, or a box's bottom right corner. */
export type Grip = "move" | "size";

/** The captions have no bar of their own, so this stands for their id. */
export const CAPTIONS = "captions";

/** Whether there are caption words to fix: the engine's line, or ones a page draws (#1322). */
export const hasWords = (tl: Timeline) =>
  (tl.captions && tl.captionsY !== undefined) || !!tl.captionsByPage;

/**
 * Whether what was selected is still on the timeline (#416): its bar, or the
 * captions while they have words to fix. A selection that isn't is let go of, so it
 * doesn't come back, fields and all, when the bar does.
 */
export function stillThere(
  tl: Timeline,
  kind: "clip" | "text" | "overlay" | "sound" | typeof CAPTIONS,
  id: string,
): boolean {
  if (kind === CAPTIONS) return hasWords(tl);
  const bars = { clip: tl.clips, text: tl.texts, overlay: tl.inserts, sound: tl.sound }[kind];
  return bars.some((b) => b.id === id);
}

// ponytail: the captions' height isn't in the contract, so they're drawn as a band a tenth of
// the picture tall, and a text is never less. Use the measured height once the engine sends one.
export const BAND = 0.1;

/** The smallest a box is dragged to: well over the contract's 0.01, so a finger can still take it. */
export const SMALLEST = 0.05;

const round = (n: number) => Math.round(n * 1000) / 1000;
const held = (n: number, least: number, most: number) => Math.max(least, Math.min(n, most));
const band = (middle: number): Area => ({ x: 0, y: middle - BAND / 2, w: 1, h: BAND });
/** An area drawn with all of it in the picture, wherever its middle is. */
export const inside = (a: Area): Area => ({ ...a, y: held(a.y, 0, Math.max(0, 1 - a.h)) });
// ponytail: the engine measures a text in its font as it renders, and the page has neither the
// font nor the measure. This estimates from the render's own geometry (packages/captions page.ts):
// letters 7.5% of a tall picture's width or 5% of a wide one's height, times `size`, in lines at
// most 90% or 60% of its width, the block kept inside the picture. A letter is taken as 0.6 of its
// height wide and a line as 1.2 tall, with the classic outline of 0.2 above and below, whatever
// the font and style. Use the measured box once it's sent.
function textArea(b: Bar & { y: number }, shape: number): Area {
  const tall = shape <= 1;
  const em = (tall ? 0.075 : 0.05 / shape) * (b.size ?? 1);
  const line = tall ? 0.9 : 0.6;
  const paragraphs = (b.text ?? b.label).split("\n");
  // Whole words to a line, as many letters as it holds; a longer word is broken.
  const holds = Math.max(1, Math.floor(line / (0.6 * em) + 1e-6));
  const wrap = new RegExp(`\\S.{0,${holds - 1}}(?!\\S)|\\S{${holds}}`, "g");
  const lines = paragraphs.reduce((n, p) => n + (p.match(wrap)?.length ?? 1), 0);
  // A reduce, not Math.max(...): a text of many thousands of lines would overflow the stack.
  const longest = paragraphs.reduce((m, p) => Math.max(m, p.length * 0.6 * em), 0);
  const w = held(longest + 0.06, 0.2, Math.min(1, line + 0.06));
  const h = held((lines * 1.2 + 0.4) * em * shape, BAND, 1);
  return { x: held((b.x ?? 0.5) - w / 2, 0, 1 - w), y: b.y - h / 2, w, h };
}
const SIDES = ["x", "y", "w", "h"] as const;
const same = (a: Area, b: Area) => SIDES.every((s) => round(a[s]) === round(b[s]));

/**
 * Where the picture is inside an element that shows all of it with bars at
 * the sides or above and below (`object-contain`), in the element's pixels.
 * Nothing until both sizes are known.
 */
export function fit(
  el: { w: number; h: number },
  video: { w: number; h: number },
): Area | undefined {
  if (!(el.w > 0 && el.h > 0 && video.w > 0 && video.h > 0)) return undefined;
  const scale = Math.min(el.w / video.w, el.h / video.h);
  const w = video.w * scale;
  const h = video.h * scale;
  return { x: (el.w - w) / 2, y: (el.h - h) / 2, w, h };
}

/**
 * What's in the picture at `time`: overlays that have a part of the picture
 * of their own (one that fills it has nothing to take hold of, and one that
 * follows something isn't where its box says, and can't be moved by hand),
 * texts and the captions. The biggest comes first, so where two overlap the smaller
 * one is on top and can still be taken. `shape` is the picture's width over
 * its height.
 */
export function showing(tl: Timeline, time: number, shape = 16 / 9): Mark[] {
  const now = <T extends { start: number; length: number }>(bars: T[]) =>
    bars.filter((b) => time >= b.start && time < b.start + b.length);
  const marks: Mark[] = [];
  for (const b of now(tl.inserts)) {
    if (!b.box || b.follows) continue;
    marks.push({ kind: "overlay", id: b.id, label: b.label, area: b.box });
  }
  for (const b of now(tl.texts)) {
    if (b.y === undefined) continue;
    const area = textArea({ ...b, y: b.y }, shape);
    marks.push({ kind: "text", id: b.id, label: b.label, area });
  }
  if (tl.captions && tl.captionsY !== undefined) {
    marks.push({ kind: "captions", id: CAPTIONS, label: "Captions", area: band(tl.captionsY) });
  }
  return marks.sort((a, b) => b.area.w * b.area.h - a.area.w * a.area.h);
}

/**
 * Where a mark would be after a drag of `dx` across and `dy` down, each a
 * share of the picture. The captions only go up and down, and a text goes
 * anywhere (#462): each as far as its middle at the top or the bottom, and a
 * text's words all inside the picture across. All of a box stays inside the
 * picture, and it keeps SMALLEST each way.
 */
export function dragged(mark: Mark, grip: Grip, dx: number, dy: number): Area {
  const a = mark.area;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return a;
  if (mark.kind !== "overlay") {
    const y = round(held(a.y + dy, -a.h / 2, 1 - a.h / 2));
    return mark.kind === "text" ? { ...a, x: round(held(a.x + dx, 0, 1 - a.w)), y } : { ...a, y };
  }
  if (grip === "move") {
    return { ...a, x: round(held(a.x + dx, 0, 1 - a.w)), y: round(held(a.y + dy, 0, 1 - a.h)) };
  }
  return {
    ...a,
    w: round(held(a.w + dx, Math.min(SMALLEST, 1 - a.x), 1 - a.x)),
    h: round(held(a.h + dy, Math.min(SMALLEST, 1 - a.y), 1 - a.y)),
  };
}

/**
 * The change that puts a mark at `to`; none when that's where it is. A side
 * of a box the drag left alone keeps its own number, so a move isn't a
 * resize by a rounding.
 */
export function place(mark: Mark, to: Area): HandOp[] {
  if (same(mark.area, to)) return [];
  const side = (s: (typeof SIDES)[number]) =>
    round(to[s]) === round(mark.area[s]) ? mark.area[s] : round(to[s]);
  const box = { x: side("x"), y: side("y"), w: side("w"), h: side("h") };
  if (mark.kind === "overlay") return [{ op: "set", id: mark.id, box }];
  const y = round(to.y + to.h / 2);
  if (mark.kind === "captions") return [{ op: "captions", y }];
  // Only what the drag moved, so a text the render holds off an edge isn't moved by its mark.
  const x = round(to.x + to.w / 2);
  return [
    {
      op: "set",
      id: mark.id,
      ...(box.x !== mark.area.x && { x }),
      ...(box.y !== mark.area.y && { y }),
    },
  ];
}
