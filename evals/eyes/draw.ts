/** Pictures on a sheet: mid-grey, so the paper doesn't push the eye, each with its number or letter over it. */
import { LETTERS } from "../blind/index.ts";
import { ffmpeg } from "../blind/versions.ts";

/** 0 to 9, three pixels across and five down, a row at a time. */
const DIGITS = [
  ...["111101101101111", "010110010010111", "111001111100111", "111001111001111"],
  ...["101101111001001", "111100111001111", "111100111101111", "111001001010010"],
  ...["111101111101111", "111101111001111"],
];
const DOT = 4;
/** Between two pictures, and over each for its name. */
export const [GAP, OVER] = [8, 32];
/** Mid-grey, #7c7c7c. */
const GREY = 124;

export type Cell = {
  /** RGB24, `w` by `h`, at `x` and `y`. */
  rgb: Uint8Array;
  w: number;
  h: number;
  x: number;
  y: number;
  /** Digits or a capital, A to H, over its corner. */
  name?: string;
};

/** `cells` on a sheet just big enough, as a JPEG at `file`. */
export async function draw(cells: Cell[], file: string): Promise<void> {
  const [W, H] = [
    Math.max(...cells.map((c) => c.x + c.w)) + GAP,
    Math.max(...cells.map((c) => c.y + c.h)) + GAP,
  ];
  const page = new Uint8Array(W * H * 3).fill(GREY);
  for (const { rgb, w, h, x, y, name = "" } of cells) {
    for (let j = 0; j < h; j++)
      page.set(rgb.subarray(j * w * 3, (j + 1) * w * 3), ((y + j) * W + x) * 3);
    for (const [k, c] of [...name].entries()) {
      const glyph = /\d/.test(c) ? DIGITS[Number(c)] : LETTERS[c.charCodeAt(0) - 65];
      for (const [p, on] of [...(glyph ?? "")].entries())
        for (let j = 0; on === "1" && j < DOT; j++) {
          const row = y - OVER + 6 + Math.floor(p / 3) * DOT + j;
          const from = (row * W + x + (k * 4 + (p % 3)) * DOT) * 3;
          page.fill(0, from, from + DOT * 3);
        }
    }
  }
  const raw = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", "-"];
  await ffmpeg([...raw, "-frames:v", "1", "-q:v", "2", file], page);
}
