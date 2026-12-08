import type { Area, HandOp, Timeline } from "@mockingbird/wire";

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
  area: Area;
  /** It follows something in the picture, so it can't be moved by hand. */
  follows?: true;
};

/** What a drag takes hold of: the whole thing, or a box's bottom right corner. */
export type Grip = "move" | "size";

/** The captions have no bar of their own, so this stands for their id. */
export const CAPTIONS = "captions";

// ponytail: a text's height isn't in the contract, so a text and the captions are drawn as a
// band a tenth of the picture tall. Use the measured height once the engine sends one.
export const BAND = 0.1;

/** The smallest a box is dragged to: well over the contract's 0.01, so a finger can still take it. */
export const SMALLEST = 0.05;

const round = (n: number) => Math.round(n * 1000) / 1000;
const held = (n: number, least: number, most: number) => Math.max(least, Math.min(n, most));
const band = (middle: number, w = 1): Area => ({
  x: (1 - w) / 2,
  y: held(middle - BAND / 2, 0, 1 - BAND),
  w,
  h: BAND,
});
// ponytail: a text's width isn't in the contract either. The engine centres it, in letters 7.5%
// of the picture's width or 5% of its height, whichever is less, and a letter is about 0.6 of
// that wide. Wrapped lines and wide scripts aren't counted. Use the measured width once it's sent.
const wide = (letters: number, shape: number) =>
  held(letters * 0.6 * Math.min(0.075, 0.05 / shape) + 0.06, 0.2, 1);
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
 * The video a render is of. A render's name is its path in the thread's
 * folder, `videos/<the video's name>/<file>`, so it's the timeline named by
 * one of the folders on the way.
 */
export function videoOf(output: string, timelines: Timeline[]): Timeline | undefined {
  const folders = output.split("/").slice(0, -1);
  return timelines.find((t) => folders.includes(t.name));
}

/**
 * What's in the picture at `time`: overlays that have a part of the picture
 * of their own (one that fills it has nothing to take hold of), texts and
 * the captions. The biggest comes first, so where two overlap the smaller
 * one is on top and can still be taken. `shape` is the picture's width over
 * its height.
 */
export function showing(tl: Timeline, time: number, shape = 16 / 9): Mark[] {
  const now = <T extends { start: number; length: number }>(bars: T[]) =>
    bars.filter((b) => time >= b.start && time < b.start + b.length);
  const marks: Mark[] = [];
  for (const b of now(tl.inserts)) {
    if (!b.box) continue;
    const follows = b.follows ? { follows: b.follows } : {};
    marks.push({ kind: "overlay", id: b.id, label: b.label, area: b.box, ...follows });
  }
  for (const b of now(tl.texts)) {
    if (b.y === undefined) continue;
    const area = band(b.y, wide((b.text ?? b.label).length, shape));
    marks.push({ kind: "text", id: b.id, label: b.label, area });
  }
  if (tl.captions && tl.captionsY !== undefined) {
    marks.push({ kind: "captions", id: CAPTIONS, label: "Captions", area: band(tl.captionsY) });
  }
  return marks.sort((a, b) => b.area.w * b.area.h - a.area.w * a.area.h);
}

/**
 * Where a mark would be after a drag of `dx` across and `dy` down, each a
 * share of the picture. A text and the captions only go up and down. All of
 * it stays inside the picture, and a box keeps SMALLEST each way.
 */
export function dragged(mark: Mark, grip: Grip, dx: number, dy: number): Area {
  const a = mark.area;
  if (mark.follows || !Number.isFinite(dx) || !Number.isFinite(dy)) return a;
  if (mark.kind !== "overlay") return { ...a, y: round(held(a.y + dy, 0, 1 - a.h)) };
  if (grip === "move") {
    return { ...a, x: round(held(a.x + dx, 0, 1 - a.w)), y: round(held(a.y + dy, 0, 1 - a.h)) };
  }
  return {
    ...a,
    w: round(held(a.w + dx, Math.min(SMALLEST, 1 - a.x), 1 - a.x)),
    h: round(held(a.h + dy, Math.min(SMALLEST, 1 - a.y), 1 - a.y)),
  };
}

/** The change that puts a mark at `to`; none when that's where it is, or it follows something. */
export function place(mark: Mark, to: Area): HandOp[] {
  if (mark.follows || same(mark.area, to)) return [];
  const box = { x: round(to.x), y: round(to.y), w: round(to.w), h: round(to.h) };
  if (mark.kind === "overlay") return [{ op: "set", id: mark.id, box }];
  const y = round(to.y + to.h / 2);
  return [mark.kind === "captions" ? { op: "captions", y } : { op: "set", id: mark.id, y }];
}
