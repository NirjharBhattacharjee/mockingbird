/**
 * The files colourists swap (docs/COLOUR.md §10), as maths on text and
 * numbers: `.cube` (Resolve's 1D shaper and `DOMAIN_MIN/MAX` too), Autodesk
 * `.3dl`, a Hald CLUT's pixels, and the ASC CDL as `.cdl`/`.cc`/`.ccc` XML or
 * an EDL's `*ASC_SOP`/`*ASC_SAT` lines. Reading a LUT gives a function from
 * a colour to a colour, and `resample` makes the canonical 33-point `.cube`
 * the library keeps. No I/O; `apps/daemon/src/colour/files.ts` reads and
 * writes the files.
 */
import { type Lut, sample } from "./bake.ts";

type V3 = [number, number, number];
/** A colour in, a colour out, both 0 to 1 a channel as `lut3d` sees them. */
export type ColourFn = (c: V3) => V3;

/** The size of the `.cube` the library keeps. */
export const CANONICAL = 33;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const numbers = (line: string) =>
  line
    .trim()
    .split(/[\s,]+/)
    .map(Number);
const rows = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean);

/** A 1D table (`n` rows of r, g, b) read per channel at `u` from 0 to 1. */
function table(data: number[][], u: V3): V3 {
  const n = data.length - 1;
  return u.map((x, c) => {
    const at = clamp01(x) * n;
    const i = Math.min(n - 1, Math.floor(at));
    const t = at - i;
    return (data[i]?.[c] as number) * (1 - t) + (data[i + 1]?.[c] as number) * t;
  }) as V3;
}

/** A parsed `.cube` as a function. A 1D table only, a 3D one only, or Resolve's 1D shaper then 3D. */
export function readCube(text: string): ColourFn {
  let size1 = 0;
  let size3 = 0;
  let min: V3 = [0, 0, 0];
  let max: V3 = [1, 1, 1];
  let range1: [number, number] | undefined;
  let range3: [number, number] | undefined;
  const data: number[][] = [];
  for (const line of rows(text)) {
    const [key, ...rest] = line.split(/\s+/);
    if (/^[-+\d.]/.test(key as string)) {
      const v = numbers(line);
      if (v.length !== 3 || v.some((x) => !Number.isFinite(x)))
        throw new Error(`Not a .cube data row: "${line}"`);
      data.push(v);
    } else if (key === "LUT_1D_SIZE") size1 = Number(rest[0]);
    else if (key === "LUT_3D_SIZE") size3 = Number(rest[0]);
    else if (key === "DOMAIN_MIN") min = numbers(rest.join(" ")) as V3;
    else if (key === "DOMAIN_MAX") max = numbers(rest.join(" ")) as V3;
    else if (key === "LUT_1D_INPUT_RANGE") range1 = numbers(rest.join(" ")) as [number, number];
    else if (key === "LUT_3D_INPUT_RANGE") range3 = numbers(rest.join(" ")) as [number, number];
  }
  if (!(size1 >= 2 || size3 >= 2))
    throw new Error("Not a .cube: it has no LUT_1D_SIZE or LUT_3D_SIZE.");
  const want = (size1 >= 2 ? size1 : 0) + (size3 >= 2 ? size3 ** 3 : 0);
  if (data.length !== want)
    throw new Error(`The .cube has ${data.length} rows; its sizes say ${want}.`);
  if (min.length !== 3 || max.length !== 3 || min.some((v, i) => !((max[i] ?? NaN) > v)))
    throw new Error(
      "The .cube's DOMAIN_MIN and DOMAIN_MAX aren't three numbers each, min below max.",
    );
  for (const [key, r] of [
    ["LUT_1D_INPUT_RANGE", range1],
    ["LUT_3D_INPUT_RANGE", range3],
  ] as const)
    if (r && !(r.length === 2 && r.every(Number.isFinite) && r[0] < r[1]))
      throw new Error(`The .cube's ${key} isn't two numbers, the first below the second.`);
  const shaper = size1 >= 2 ? data.slice(0, size1) : undefined;
  const lut3: Lut | undefined =
    size3 >= 2
      ? { size: size3, data: Float64Array.from(data.slice(shaper ? size1 : 0).flat()) }
      : undefined;
  const dom = (r: [number, number] | undefined, c: number): [number, number] =>
    r ? r : [min[c] as number, max[c] as number];
  const unit = (v: V3, r?: [number, number]) =>
    v.map((x, c) => {
      const [lo, hi] = dom(r, c);
      return (x - lo) / (hi - lo);
    }) as V3;
  return (c) => {
    const v = shaper ? table(shaper, unit(c, range1)) : c;
    // After a shaper the 3D table reads 0 to 1; alone, it reads the domain.
    return lut3
      ? sample(lut3, unit(v, range3 ?? (shaper ? [0, 1] : undefined)).map(clamp01) as V3)
      : v;
  };
}

/**
 * Autodesk `.3dl`: an optional line of grid positions, then integer rows with
 * red slowest and blue fastest, in 10, 12 or 16 bits (a `Mesh in out` line
 * names the output's; without one the largest value, or the header's, says).
 * ponytail: a 12-bit file that never reaches 1023 reads as 10-bit; add a
 * `depth` argument if that bites.
 */
export function read3dl(text: string): Lut {
  const lines = rows(text);
  const mesh = lines
    .find((l) => /^mesh\s/i.test(l))
    ?.split(/\s+/)
    .map(Number);
  const nums = lines.filter((l) => /^[-+\d.]/.test(l)).map(numbers);
  if (!nums.length || nums.some((r) => r.some((x) => !Number.isFinite(x))))
    throw new Error("Not a .3dl: no rows of numbers.");
  const first = (nums[0] as number[]).length;
  const header = nums.length - 1 === first ** 3;
  const body = header ? nums.slice(1) : nums;
  const size = Math.round(Math.cbrt(body.length));
  if (size < 2 || size ** 3 !== body.length || body.some((r) => r.length !== 3))
    throw new Error(`A .3dl has a cube of rows (size³); this has ${body.length}.`);
  const top = body
    .flat()
    .reduce((a, v) => Math.max(a, v), header ? ((nums[0] as number[]).at(-1) ?? 0) : 0);
  const bits = mesh?.[2];
  const full =
    bits && bits > 0 && bits <= 16
      ? 2 ** bits - 1
      : top <= 1.0001 && body.flat().some((v) => v % 1)
        ? 1
        : ([1023, 4095, 65535].find((m) => top <= m) ?? 65535);
  const data = new Float64Array(size ** 3 * 3);
  body.forEach((row, i) => {
    // Row i is (r, g, b) = (⌊i / n²⌋, ⌊i / n⌋ mod n, i mod n); a .cube keeps red fastest.
    const [r, g, b] = [Math.floor(i / size ** 2), Math.floor(i / size) % size, i % size];
    const at = ((b * size + g) * size + r) * 3;
    for (let c = 0; c < 3; c++) data[at + c] = (row[c] as number) / full;
  });
  return { size, data };
}

/**
 * A Hald CLUT's pixels (`side` by `side`, 16-bit RGB, row after row) as a
 * function: level `L` is `L³` pixels a side and `L²` points a channel, red
 * changing fastest. An 8-bit image (every value a multiple of 257, as most
 * apps save one) was made from points rounded to 8 bits, so each point is read
 * at the value it was made from, not at `k / (L² − 1)`. On a strong grade at
 * level 8 that took the round trip from 0.47 ΔE2000 mean to 0.15.
 */
export function readHald(rgb16: ArrayLike<number>, side: number): ColourFn {
  const level = Math.round(Math.cbrt(side));
  if (level < 2 || level ** 3 !== side || rgb16.length !== side * side * 3)
    throw new Error(
      `Not a Hald CLUT: ${side} pixels a side isn't a whole level cubed (8 gives 512).`,
    );
  const size = level * level;
  const lut: Lut = { size, data: Float64Array.from(rgb16, (v) => v / 65535) };
  if (!Array.prototype.every.call(rgb16, (v: number) => v % 257 === 0)) return lutFn(lut);
  const at = Array.from({ length: size }, (_, k) => Math.round((255 * k) / (size - 1)) / 255);
  // The lattice position of value `v`, between the two points whose made-from values hold it.
  const position = (v: number) => {
    let i = 0;
    while (i < size - 2 && v > (at[i + 1] as number)) i++;
    const [lo, hi] = [at[i] as number, at[i + 1] as number];
    return (i + clamp01((v - lo) / (hi - lo))) / (size - 1);
  };
  return (c) => sample(lut, c.map(position) as V3);
}

/**
 * The identity Hald CLUT of `level` as 8-bit RGB, `level³` pixels a side:
 * point `k` of `level²` is `round(255k / (level² − 1))`, which `readHald`
 * reads back at that value. ffmpeg's `haldclutsrc` rounds some points down a
 * step, so this makes its own.
 */
export function haldIdentity(level: number): Uint8Array {
  const n = level * level;
  const out = new Uint8Array(n ** 3 * 3);
  for (let i = 0; i < n ** 3; i++)
    out.set(
      [i % n, Math.floor(i / n) % n, Math.floor(i / n ** 2)].map((k) =>
        Math.round((255 * k) / (n - 1)),
      ),
      i * 3,
    );
  return out;
}

/** The level of a Hald CLUT image `side` pixels across, or undefined if it isn't one. */
export const haldLevel = (side: number) => {
  const level = Math.round(Math.cbrt(side));
  return level >= 2 && level ** 3 === side ? level : undefined;
};

/** `lut` as a function. */
export const lutFn =
  (lut: Lut): ColourFn =>
  (c) =>
    sample(lut, c);

/** `f` as a `.cube`'s text, `size` points a side, red fastest. */
export function writeCube(f: ColourFn, title: string, size = CANONICAL): string {
  const out = [`TITLE "${title.replace(/"/g, "'")}"`, `LUT_3D_SIZE ${size}`];
  const n = size - 1;
  for (let b = 0; b <= n; b++)
    for (let g = 0; g <= n; g++)
      for (let r = 0; r <= n; r++)
        out.push(
          f([r / n, g / n, b / n])
            .map((v) => v.toFixed(6))
            .join(" "),
        );
  return `${out.join("\n")}\n`;
}

export * from "./cdl-files.ts";
