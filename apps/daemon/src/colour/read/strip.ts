/** The two pictures `color_read` puts together itself: the cut's shots in order, and the spots it measured. Both on mid grey, so nothing round a colour tints it. */
import { statSync } from "node:fs";
import { layout } from "../../contact-sheet.ts";
import { number } from "../sheet.ts";
import { type Picture, saveJpeg } from "./picture.ts";

/** Shots on a sheet, at most. */
const MOST = 24;
/** What the pictures of one reply may hold together, in bytes (mcp/call.ts), and so a picture by itself. */
export const ROOM = 700_000;
/** The most one sheet of the strip may, and the least it's squeezed to when there are many. */
const [SHEET, TIGHT] = [250_000, 150_000];
const GREY = 128;
/** The grey between two pictures. */
const GAP = 12;

/** `n` shots shared out over as few sheets as hold them, as evenly as they go. */
export function sheetsOf(n: number): number[] {
  const sheets = Math.ceil(n / MOST);
  return Array.from(
    { length: sheets },
    (_, k) => Math.floor(((k + 1) * n) / sheets) - Math.floor((k * n) / sheets),
  );
}

type Size = [number, number];
/**
 * The place each picture has on a sheet of the strip, for pictures of `sizes`, and the sheet's own
 * size: 1568 pixels a side at most. The places have the shape of the first.
 */
export function placesOf(sizes: Size[]) {
  const [W, H] = sizes[0] as Size;
  const aspect = W / H;
  const { w: across, columns } = layout(sizes.length, 1, aspect);
  const whole = (v: number) => Math.max(2, 2 * Math.floor(v / 2));
  // Room for the grey between them both ways: `layout` counts on less of it.
  const h = whole(Math.min((across - GAP) / aspect, across / aspect - GAP));
  const w = whole(h * aspect);
  const places = sizes.map(([ow, oh], i) => {
    const k = Math.min(w / ow, h / oh);
    const [pw, ph] = [Math.max(2, Math.round(ow * k)), Math.max(2, Math.round(oh * k))];
    return {
      ...{ w: pw, h: ph },
      x: GAP + (i % columns) * (w + GAP) + ((w - pw) >> 1),
      y: GAP + Math.floor(i / columns) * (h + GAP) + ((h - ph) >> 1),
    };
  });
  const down = Math.ceil(sizes.length / columns);
  return { w: columns * (w + GAP) + GAP, h: down * (h + GAP) + GAP, places };
}

/** A sheet of the strip being drawn: each shot's picture is put in as it comes. */
export class Sheet {
  readonly #sheet: Picture;
  readonly #places: ReturnType<typeof placesOf>["places"];

  /** For pictures of `sizes`, with their `numbers`. */
  constructor(
    sizes: Size[],
    private numbers: number[],
  ) {
    const { w, h, places } = placesOf(sizes);
    this.#sheet = blank(w, h);
    this.#places = places;
  }

  put(i: number, p: Picture) {
    const at = this.#places[i];
    if (!at) return;
    paste(this.#sheet, shrunk(p, at.w, at.h), at.x, at.y);
    number(this.#sheet.rgb, this.#sheet.w, at.x, at.y, this.numbers[i] as number);
  }

  /** Saves it in `file`, one of `sheets`: small enough for all of them to go in one reply. */
  save(file: string, sheets: number) {
    return saveWithin(this.#sheet, file, Math.max(TIGHT, Math.min(SHEET, ROOM / sheets)), 4);
  }
}

/** Saves `p` in `file` at quality `q`, or at the first below it that holds it to `most` bytes. */
async function saveWithin(p: Picture, file: string, most: number, q: number) {
  for (const to of [q, 6, 9, 14, 22, 31]) {
    await saveJpeg(p, file, to);
    if (statSync(file).size <= most) return;
  }
}

const blank = (w: number, h: number): Picture => {
  const [W, H] = [w + (w % 2), h + (h % 2)];
  return { rgb: new Uint8Array(W * H * 3).fill(GREY), w: W, h: H };
};

function paste(on: Picture, p: Picture, x: number, y: number) {
  for (let j = 0; j < p.h; j++)
    on.rgb.set(p.rgb.subarray(j * p.w * 3, (j + 1) * p.w * 3), ((y + j) * on.w + x) * 3);
}

/** A part of a picture. */
export type Box = { x: number; y: number; w: number; h: number };

/** The means of `p`'s pixels, or of those in `box`, in `w`x`h` even parts. */
export function means(p: Picture, w: number, h: number, box: Box = { x: 0, y: 0, w: p.w, h: p.h }) {
  const out = new Float64Array(w * h * 3);
  const count = new Float64Array(w * h);
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      const to = Math.floor((y * h) / box.h) * w + Math.floor((x * w) / box.w);
      const from = ((box.y + y) * p.w + box.x + x) * 3;
      count[to] = (count[to] as number) + 1;
      for (let k = 0; k < 3; k++)
        out[to * 3 + k] = (out[to * 3 + k] as number) + (p.rgb[from + k] as number);
    }
  return out.map((v, i) => v / (count[Math.floor(i / 3)] || 1));
}

const shrunk = (p: Picture, w: number, h: number): Picture => ({
  ...{ rgb: Uint8Array.from(means(p, w, h), Math.round), w, h },
});

/** `box` of `p`, enlarged to `w`x`h`. */
function enlarged(p: Picture, box: Box, w: number, h: number): Picture {
  const rgb = new Uint8Array(w * h * 3);
  const at = (x: number, y: number, k: number) =>
    p.rgb[((box.y + y) * p.w + box.x + x) * 3 + k] as number;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [x, y] = [
        Math.min(box.w - 1, Math.max(0, ((i + 0.5) * box.w) / w - 0.5)),
        Math.min(box.h - 1, Math.max(0, ((j + 0.5) * box.h) / h - 0.5)),
      ];
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const [x1, y1] = [Math.min(box.w - 1, x0 + 1), Math.min(box.h - 1, y0 + 1)];
      const [fx, fy] = [x - x0, y - y0];
      for (let k = 0; k < 3; k++)
        rgb[(j * w + i) * 3 + k] = Math.round(
          (at(x0, y0, k) * (1 - fx) + at(x1, y0, k) * fx) * (1 - fy) +
            (at(x0, y1, k) * (1 - fx) + at(x1, y1, k) * fx) * fy,
        );
    }
  return { rgb, w, h };
}

/** A square of `side` pixels round a point 0 to 1 across and down `p`, held inside it, as `patch` holds it. */
export function boxAt({ w, h }: Picture, at: { x: number; y: number }, side: number): Box {
  const [bw, bh] = [Math.min(side, w), Math.min(side, h)];
  const held = (v: number, size: number, b: number) =>
    Math.min(size - b, Math.max(0, Math.round(v * size - b / 2)));
  return { x: held(at.x, w, bw), y: held(at.y, h, bh), w: bw, h: bh };
}

/** How big each spot's crop is on their picture, and how much of its still's width it shows. */
const [CROP, ROUND] = [384, 5];

/** Each spot with what's round it, its square outlined and its number in the corner, saved in `file`. */
export async function saveCrops(spots: { still: Picture; box: Box }[], file: string) {
  const columns = Math.min(4, Math.ceil(Math.sqrt(spots.length)));
  const down = Math.ceil(spots.length / columns);
  const sheet = blank(columns * (CROP + GAP) + GAP, down * (CROP + GAP) + GAP);
  for (const [i, { still, box }] of spots.entries()) {
    const middle = { x: (box.x + box.w / 2) / still.w, y: (box.y + box.h / 2) / still.h };
    const round = boxAt(still, middle, Math.round(still.w / ROUND));
    const k = CROP / Math.max(round.w, round.h);
    const [w, h] = [Math.round(round.w * k), Math.round(round.h * k)];
    const x = GAP + (i % columns) * (CROP + GAP);
    const y = GAP + Math.floor(i / columns) * (CROP + GAP);
    const crop = enlarged(still, round, w, h);
    const [bx, by] = [Math.round((box.x - round.x) * k), Math.round((box.y - round.y) * k)];
    outline(crop, { x: bx, y: by, w: Math.round(box.w * k), h: Math.round(box.h * k) });
    paste(sheet, crop, x, y);
    number(sheet.rgb, sheet.w, x, y, i + 1);
  }
  await saveWithin(sheet, file, ROOM, 3);
}

/** Lines of white in black just outside `b`, to be seen on anything: the pixels in it are left as they are. */
function outline(p: Picture, b: Box) {
  for (let y = b.y - 5; y < b.y + b.h + 5; y++)
    for (let x = b.x - 5; x < b.x + b.w + 5; x++) {
      if (x < 0 || y < 0 || x >= p.w || y >= p.h) continue;
      const out = Math.max(b.x - x, x - (b.x + b.w - 1), b.y - y, y - (b.y + b.h - 1));
      if (out < 1) continue;
      p.rgb.fill(out > 1 && out < 5 ? 255 : 0, (y * p.w + x) * 3, (y * p.w + x + 1) * 3);
    }
}
