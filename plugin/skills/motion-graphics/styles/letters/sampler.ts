// Cross-stitch's lettering: a 3x5 sampler alphabet, and finer stitches from a
// font for a letter it hasn't got.
import { len } from "../look.ts";
import { inked, pieces } from "./font.ts";

// A 3x5 sampler alphabet: five rows of three cells each.
const GLYPHS: Record<string, string> = {
  A: "010101111101101",
  B: "110101110101110",
  C: "011100100100011",
  D: "110101101101110",
  E: "111100110100111",
  F: "111100110100100",
  G: "011100101101011",
  H: "101101111101101",
  I: "111010010010111",
  J: "001001001101010",
  K: "101101110101101",
  L: "100100100100111",
  M: "101111111101101",
  N: "110101101101101",
  O: "010101101101010",
  P: "110101110100100",
  Q: "010101101111011",
  R: "110101110101101",
  S: "011100010001110",
  T: "111010010010010",
  U: "101101101101111",
  V: "101101101101010",
  W: "101101111111101",
  X: "101101010101101",
  Y: "101101010010010",
  Z: "111001010100111",
  "0": "111101101101111",
  "1": "010110010010111",
  "2": "110001010100111",
  "3": "110001010001110",
  "4": "101101111001001",
  "5": "111100110001110",
  "6": "011100111101111",
  "7": "111001010010010",
  "8": "111101111101111",
  "9": "111101111001110",
  "%": "101001010100101",
  "?": "110001010000010",
  ",": "000000000010100",
  ".": "000000000000010",
  "!": "010010010000010",
  "-": "000000111000000",
  ":": "000010000010000",
  "'": "010010000000000",
};

/** The stitches in an average letter, so a title in another script is worked as fast as a Latin one. */
const LATIN = Object.keys(GLYPHS).filter((c) => /[A-Z]/.test(c));
const USUAL =
  LATIN.map((c) => GLYPHS[c])
    .join("")
    .replaceAll("0", "").length / LATIN.length;

/** A stitch's corner, and its size if it isn't a whole cell. */
export type Stitch = [number, number, number?];

/**
 * A string's stitches from its top left corner, on a grid of `C` pixels, `k`
 * of them to a glyph's cell; `work` is how many a Latin string has, for the
 * time they take. `top` and `bottom` are where the stitches reach, and `plain`
 * is whether the sampler had every letter.
 */
export function textCells(s: string, k: number, C: number) {
  const cells: Stitch[] = [];
  let cx = 0;
  let work = 0;
  let plain = true;
  for (const { text, glyph } of pieces(s, GLYPHS)) {
    if (glyph) {
      for (let r = 0; r < 5; r++)
        for (let c = 0; c < 3; c++)
          if (glyph[r * 3 + c] === "1")
            for (let a = 0; a < k * k; a++, work++)
              cells.push([cx + (c * k + Math.floor(a / k)) * C, (r * k + (a % k)) * C]);
    } else if (text.trim()) {
      plain = false;
      const f = C / (k > 1 ? 2 : 3);
      const word = inked(text, Math.round((8 * k * C) / f), 500);
      for (const [i, j] of word.cells) cells.push([cx + i * f, 5 * k * C + j * f, f]);
      work += len(text.replace(/\s/g, "")) * USUAL * k * k;
      cx += Math.ceil((word.w * f) / C - 3 * k) * C;
    }
    cx += 4 * k * C;
  }
  const h = 5 * k * C;
  let [top, bottom] = [0, h];
  for (const [, y, f = C] of cells) [top, bottom] = [Math.min(top, y), Math.max(bottom, y + f)];
  return { cells, work, k, w: cx - k * C, h, top, bottom, plain };
}
