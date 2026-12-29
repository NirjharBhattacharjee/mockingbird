/**
 * Graded shots side by side, as pictures an agent or a person can judge: each
 * shot's best moment through one grade after another, numbered, as big as a
 * few sheets let them be. Drawn through the filters the render uses, finishing and all.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { ffmpeg, GAP, layout } from "../contact-sheet.ts";
import type { Effect } from "../effects/catalog.ts";
import { RGB } from "../effects/clear.ts";
import { pictureSteps } from "../effects/filters.ts";
import type { Mask } from "../effects/masks.ts";
import { toSdrFor } from "../inspect/hdr.ts";
import { is601, RGB_709, TO_709 } from "../inspect/matrix.ts";
import { even, probe, SQUARE } from "../inspect/probe.ts";
import { stillFolder } from "../inspect/still-folder.ts";
import { seekable } from "../inspect/stream.ts";
import { fewThreads } from "../inspect/threads.ts";
import { threadOf } from "../project/thread.ts";
import { inBatches } from "../render/batch.ts";
import type { Seen } from "./see.ts";

/** One shot's row: its moment through each of `looks`, an effect list apiece. */
export type Row = { shot: Seen; looks: Effect[][] };

/** Pictures are as big as this many sheets let them be, and no more than so many shots go on one. */
const [SHEETS, MOST] = [4, 12];

/** The digits 0 to 9, three pixels across and five down, a row at a time. */
const FONT = [
  ...["111101101101111", "010110010010111", "111001111100111", "111001111001111"],
  ...["101101111001001", "111100111001111", "111100111101111", "111001001010010"],
  ...["111101111101111", "111101111001111"],
];

/** How many of `n` rows go on a sheet: three when that's few sheets, so skin is big enough to judge, and any more that fit at the same size. */
export function perSheet(n: number, across: number, aspect: number): number {
  let k = Math.min(MOST, Math.max(3, Math.ceil(n / SHEETS)));
  const { w } = layout(k, across, aspect);
  while (k < MOST && layout(k + 1, across, aspect).w >= w) k++;
  return k;
}

/** The shape of a row's pictures. The sheet's first says how big a place each picture gets. */
function aspectOf([row]: Row[]): number {
  const [w = 16, h = 9] = (row?.shot.size ?? "").split("x").map(Number);
  return w / h;
}

/** As big as `row`'s picture goes in its place, `w`x`h`, in its own shape. */
function fitted(row: Row, aspect: number, w: number, h: number): [number, number] {
  const own = aspectOf([row]);
  if (own === aspect) return [w, h];
  return own > aspect
    ? [w, Math.min(h, Math.max(2, even(w / own)))]
    : [Math.min(w, Math.max(2, even(h * own))), h];
}

/** Draws `rows` in a new folder (`stillFolder`) and returns the sheets' paths. */
export async function sheets(rows: Row[]): Promise<string[]> {
  const dir = stillFolder(threadOf(), "grade");
  const out: string[] = [];
  const each = perSheet(rows.length, rows[0]?.looks.length ?? 1, aspectOf(rows));
  try {
    for (let k = 0; k < rows.length; k += each) {
      const file = join(dir, `sheet-${out.length + 1}.jpg`);
      await draw(rows.slice(k, k + each), k + 1, file);
      out.push(file);
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return out;
}

async function draw(rows: Row[], first: number, file: string): Promise<void> {
  const across = rows[0]?.looks.length ?? 1;
  const aspect = aspectOf(rows);
  const { w, h, columns } = layout(rows.length, across, aspect);
  const [width, height] = [
    even(columns * across * (w + GAP)),
    even(Math.ceil(rows.length / columns) * (h + GAP)),
  ];
  const sheet = new Uint8Array(width * height * 3).fill(255);
  await inBatches(rows, 4, async (row, i) => {
    const [x, y] = [(i % columns) * across * (w + GAP), Math.floor(i / columns) * (h + GAP)];
    const [pw, ph] = fitted(row, aspect, w, h);
    // In the middle of its place, with the sheet's white round it.
    const [left, top] = [x + ((w - pw) >> 1), y + ((h - ph) >> 1)];
    for (const [k, effects] of row.looks.entries()) {
      const rgb = await still(row.shot, effects, pw, ph);
      for (let j = 0; j < ph; j++)
        sheet.set(
          rgb.subarray(j * pw * 3, (j + 1) * pw * 3),
          ((top + j) * width + left + k * (w + GAP)) * 3,
        );
    }
    number(sheet, width, x, y, first + i);
  });
  await ffmpeg(
    [
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${width}x${height}`, "-i", "-"],
      // Three fifths of what 2 takes and it looks the same, so both sheets of six clips fit in a reply.
      ...["-frames:v", "1", "-q:v", "4", file],
    ],
    sheet,
  );
}

/** `shot`'s moment through `effects`, `w`x`h` RGB. */
export async function still(
  shot: Seen,
  effects: Effect[],
  w: number,
  h: number,
): Promise<Uint8Array> {
  const { transfer, pix, matrix } = await probe(shot.path, { grid: false });
  // Every filter from here on reads BT.709, so a picture that isn't is made it, as the render
  // makes it: a photo's JPEG is BT.601, and an orange box in one was drawn redder than it is.
  const old = is601(matrix) && shot.base.input === "rec709";
  const into = [
    toSdrFor(transfer) ?? (RGB.test(pix) ? RGB_709 : old ? TO_709 : ""),
    `${SQUARE}${shot.crop ? `,${shot.crop.filter}` : ""}`,
    `scale=${w}:${h}:flags=area`,
  ];
  // A window on a path is where it is at this moment.
  const gone = shot.at - (shot.from ?? 0);
  const here = effects.map((e) => {
    const path = (e.mask as Mask | undefined)?.path?.map((p) => ({ ...p, at: p.at - gone }));
    return path ? { ...e, mask: { ...(e.mask as Mask), path } } : e;
  });
  const graph = [
    `[0:v]${into.filter(Boolean).join(",")}[a]`,
    ...pictureSteps(here, "[a]", "[b]", { width: w, height: h, fps: 30, length: 1 }, "s"),
    "[b]scale=in_color_matrix=bt709,format=rgb24[c]",
  ];
  // The last frame of an uneven recording can be well before the end, so its start will do.
  for (const at of [shot.at, shot.from ?? 0]) {
    const bytes = await ffmpeg([
      ...fewThreads(),
      // Seeking in a still picture, even to its start, finds no frame.
      ...(at ? ["-ss", String(at)] : []),
      ...["-i", await seekable(shot.path), "-filter_complex", graph.join(";"), "-map", "[c]"],
      ...["-frames:v", "1", "-f", "rawvideo", "-"],
    ]);
    if (bytes.length === w * h * 3) return bytes;
  }
  throw new Error(`No frame at ${shot.at} s of ${shot.path}.`);
}

/** `n` in white on black at a row's top left corner. */
export function number(sheet: Uint8Array, width: number, x: number, y: number, n: number) {
  const digits = String(n);
  const dot = 4;
  const [w, h] = [(digits.length * 4 + 1) * dot, 7 * dot];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [c, r] = [Math.floor(i / dot) - 1, Math.floor(j / dot) - 1];
      const glyph = FONT[Number(digits[Math.floor(c / 4)])];
      const on = c >= 0 && c % 4 < 3 && r >= 0 && r < 5 && glyph?.[r * 3 + (c % 4)] === "1";
      sheet.fill(on ? 255 : 0, ((y + j) * width + x + i) * 3, ((y + j) * width + x + i + 1) * 3);
    }
}
