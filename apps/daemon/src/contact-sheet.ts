import { spawn } from "@mockingbird/motion/children";
import { even } from "./inspect/probe.ts";

/** Pictures in a grid, with the time under each: `frames`' sheet, `screen_watch`'s and, the sizes, `color_grade`'s. */

/** A sheet no bigger than what models look at without shrinking it, and the pictures no bigger than this. */
const [SIDE, WIDEST] = [1560, 760];
export const GAP = 4;
/** The room under each picture for its time. */
export const STRIP = 24;

const DIGITS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "001", "001"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  ":": ["0", "1", "0", "1", "0"],
  ".": ["0", "0", "0", "0", "1"],
};
function label(t: number) {
  const ms = Math.round(t * 1000);
  return `${String(Math.floor(ms / 3_600_000)).padStart(2, "0")}:${String(Math.floor(ms / 60_000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
}

/** The size of each picture and how many rows go side by side, as big as `n` rows of `across` fit, `strip` left under each. */
export function layout(n: number, across: number, aspect: number, strip = 0) {
  let best = { w: 0, h: 0, columns: 1 };
  for (let columns = 1; columns <= n; columns++) {
    const down = Math.ceil(n / columns);
    const w = Math.min(
      WIDEST,
      SIDE / (columns * across) - GAP,
      (SIDE / down - GAP - strip) * aspect,
      WIDEST * aspect,
    );
    if (w > best.w) best = { w: even(w), h: even(w / aspect), columns };
  }
  return best;
}

/** `cells`, each `w`x`h` RGB, `columns` to a row with `gap` between, the time `at` (seconds) under each. */
export function contactSheet(
  cells: { at: number; rgb: Uint8Array }[],
  columns: number,
  w = 320,
  h = 180,
  gap = 0,
) {
  const width = columns * (w + gap);
  const height = Math.ceil(cells.length / columns) * (h + STRIP);
  const sheet = Buffer.alloc(width * height * 3);
  for (const [i, { at, rgb }] of cells.entries()) {
    const x0 = (i % columns) * (w + gap);
    const y0 = Math.floor(i / columns) * (h + STRIP);
    for (let y = 0; y < h; y++)
      sheet.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), ((y0 + y) * width + x0) * 3);
    let x = x0 + 8;
    for (const char of label(at)) {
      const glyph = DIGITS[char] as string[];
      const wide = (glyph[0] as string).length * 3;
      if (x + wide > x0 + w) break; // a very tall video's cell is narrower than its time
      for (const [gy, row] of glyph.entries())
        for (const [gx, bit] of [...row].entries())
          if (bit === "1")
            for (let dy = 0; dy < 3; dy++) {
              const p = ((y0 + h + 4 + gy * 3 + dy) * width + x + gx * 3) * 3;
              sheet.fill(255, p, p + 9);
            }
      x += wide + 3;
    }
  }
  return { width, height, sheet };
}

/** What ffmpeg writes to its output, given `input`; it fails with what it said. */
export async function ffmpeg(args: string[], input?: Uint8Array): Promise<Uint8Array> {
  const proc = spawn(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", ...args], {
    ...(input ? { stdin: input } : {}),
    ...{ stdout: "pipe", stderr: "pipe" },
  });
  const [out, why, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`ffmpeg couldn't draw the sheet: ${why.trim()}`);
  return new Uint8Array(out);
}
