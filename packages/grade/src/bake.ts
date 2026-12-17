/**
 * A grade baked into one `.cube`, 33 points a side or 65 (docs/COLOUR.md), the way
 * `inspect/hdr.ts` bakes its HDR LUT: plain TypeScript, a file named by the
 * hash of what's in it (in `<home>/cache/grades`, see `bakeInto`), no network. `render`, `scopes`
 * and the page's still all apply it with the one filter `gradeFilter` makes,
 * so what the page shows is what the render makes.
 *
 * Its own entry (`@mockingbird/grade/bake`), apart from the contract, because
 * it writes files: the page imports the contract through `packages/wire`.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cdl, cdlOff } from "./cdl.ts";
import { finishFilter } from "./finish.ts";
import { FINISH_KEYS, type Grade, LUT_NAME } from "./index.ts";
import { apply, DECODE, TO_709, type V3 } from "./inputs.ts";
import { type Lut, parseCube, sample } from "./lut.ts";
import { oklabOff, oklabStages } from "./secondary.ts";
import { tone, toneCurve, toneOff } from "./tone.ts";

export { type Lut, parseCube, sample } from "./lut.ts";

/** A curve's points, as `curveError` allows them, as a smooth function on 0-1 that never overshoots (Fritsch-Butland). */
export function curveOf(text: string): ((x: number) => number) | undefined {
  const pts = text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p.split("/").map(Number) as [number, number]);
  if (!pts.length) return;
  if (pts.length === 1) return () => (pts[0] as [number, number])[1];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const last = pts.length - 1;
  const d = xs
    .slice(1)
    .map((x, i) => ((ys[i + 1] as number) - (ys[i] as number)) / (x - (xs[i] as number)));
  const m = xs.map((_, i) => {
    if (i === 0) return d[0] as number;
    if (i === last) return d[last - 1] as number;
    const [a, b] = [d[i - 1] as number, d[i] as number];
    return a * b <= 0 ? 0 : 2 / (1 / a + 1 / b);
  });
  return (x) => {
    if (x <= (xs[0] as number)) return ys[0] as number;
    if (x >= (xs[last] as number)) return ys[last] as number;
    let i = 0;
    while (x > (xs[i + 1] as number)) i++;
    const [x0, x1, y0, y1] = [xs[i], xs[i + 1], ys[i], ys[i + 1]] as number[] as [
      number,
      number,
      number,
      number,
    ];
    const h = x1 - x0;
    const s = (x - x0) / h;
    const [h00, h10, h01, h11] = [
      2 * s ** 3 - 3 * s ** 2 + 1,
      s ** 3 - 2 * s ** 2 + s,
      -2 * s ** 3 + 3 * s ** 2,
      s ** 3 - s ** 2,
    ];
    return h00 * y0 + h10 * h * (m[i] as number) + h01 * y1 + h11 * h * (m[i + 1] as number);
  };
}

/** The display transform for log footage: scene light to display light, `WHITE` (5 stops over grey) reaching 1. */
const WHITE = 6;
const filmic = (x: number) => (x <= 0 ? 0 : (x * (1 + x / WHITE ** 2)) / (1 + x));

const C = [0, 1, 2] as const;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * What `gradePixel` builds once a grade: each stage's function, absent when it's at its
 * default, and each channel's lift, gain, gamma and offset, so a point reads no setting
 * by a name it has to put together (#619).
 */
type Stages = {
  cdl: boolean;
  tone?: (y: number) => number;
  master?: (x: number) => number;
  curves: (((x: number) => number) | undefined)[];
  oklab?: (c: V3) => V3;
  /** The white balance gains, and 2 to the exposure. */
  gains: V3;
  norm: number;
  ev: number;
  lift: V3;
  gain: V3;
  gamma: V3;
  offset: V3;
};
const built = new WeakMap<Grade, Stages>();
function stagesOf(g: Grade): Stages {
  let s = built.get(g);
  if (!s) {
    const [k, m] = [g.temperature / 100, g.tint / 100];
    const gains: V3 = [2 ** (0.5 * k), 2 ** (-0.5 * m), 2 ** (-0.5 * k)];
    const ch = ["R", "G", "B"] as const;
    s = {
      cdl: !cdlOff(g),
      tone: toneOff(g) ? undefined : toneCurve(g),
      master: curveOf(g.curve),
      curves: [curveOf(g.curveR), curveOf(g.curveG), curveOf(g.curveB)],
      oklab: oklabOff(g) ? undefined : oklabStages(g),
      gains,
      norm: 0.2126 * gains[0] + 0.7152 * gains[1] + 0.0722 * gains[2],
      ev: 2 ** g.exposure,
      lift: ch.map((c) => g.liftM + g[`lift${c}`]) as V3,
      gain: ch.map((c) => g.gainM * g[`gain${c}`]) as V3,
      gamma: ch.map((c) => g.gammaM * g[`gamma${c}`]) as V3,
      offset: ch.map((c) => g.offsetM + g[`offset${c}`]) as V3,
    };
    built.set(g, s);
  }
  return s;
}

/**
 * One colour (0-1 RGB as lut3d sees it) through `g`, in the fixed order of
 * docs/COLOUR.md §2: input to scene light, exposure, temperature and tint,
 * the display transform (log inputs only), the CDL, lift, gamma, gain and
 * offset, contrast about the pivot, the tone sliders, curves, the colour
 * wheels, the hue and saturation curves, vibrance, saturation, the clip, the
 * library LUT (`lib`), the look. A setting at its default is skipped, so the
 * identity grade is exactly the identity. `g` is read once: don't change it
 * between calls.
 */
export function gradePixel(rgb: V3, g: Grade, look?: Lut, lib?: Lut): V3 {
  const st = stagesOf(g);
  // Loops over one array, never `map`: a 65-point bake is 274,625 points (#619).
  let c: V3 = [rgb[0], rgb[1], rgb[2]];
  const log = g.input !== "rec709";
  const light = g.exposure !== 0 || g.temperature !== 0 || g.tint !== 0;
  if (log || light) {
    if (g.input === "rec709") for (const i of C) c[i] **= 2.4;
    else {
      const decode = DECODE[g.input];
      c = apply(TO_709[g.input], [decode(c[0]), decode(c[1]), decode(c[2])]);
    }
    if (light) for (const i of C) c[i] = (c[i] * st.gains[i] * st.ev) / st.norm;
    for (const i of C) c[i] = (log ? filmic(c[i]) : Math.max(0, c[i])) ** (1 / 2.4);
  }
  if (st.cdl) c = cdl(c, g);
  for (const i of C) {
    let v = c[i];
    const [lift, gain, gamma, offset] = [st.lift[i], st.gain[i], st.gamma[i], st.offset[i]];
    if (lift) v += lift * (1 - v);
    if (gain !== 1) v *= gain;
    if (gamma !== 1 && v > 0) v **= 1 / gamma;
    if (offset) v += offset;
    if (g.contrast !== 1) v = (v - g.pivot) * g.contrast + g.pivot;
    c[i] = v;
  }
  if (st.tone) c = tone(c, st.tone);
  const { master, curves } = st;
  if (master || curves[0] || curves[1] || curves[2])
    for (const i of C) {
      const v = master ? master(clamp(c[i])) : c[i];
      const f = curves[i];
      c[i] = f ? f(clamp(v)) : v;
    }
  if (st.oklab) c = st.oklab(c);
  if (g.saturation !== 1) {
    const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (const i of C) c[i] = y + g.saturation * (c[i] - y);
  }
  for (const i of C) c[i] = clamp(c[i]);
  if (lib && g.lutMix) mix(c, sample(lib, c), g.lutMix);
  if (look && g.lookMix) mix(c, sample(look, c), g.lookMix);
  return c;
}

/** `c` moved `amount` of the way to `to`. */
function mix(c: V3, to: V3, amount: number): void {
  for (const i of C) c[i] = c[i] + amount * (to[i] - c[i]);
}

/** `g` as a `.cube`'s text, `size` points a side; `lib` is its library LUT, read. */
export function cube(g: Grade, look?: Lut, size = 33, lib?: Lut): string {
  const lines = ['TITLE "mockingbird grade"', `LUT_3D_SIZE ${size}`];
  const n = size - 1;
  for (let b = 0; b <= n; b++)
    for (let gr = 0; gr <= n; gr++)
      for (let r = 0; r <= n; r++) {
        const [x, y, z] = gradePixel([r / n, gr / n, b / n], g, look, lib);
        lines.push(`${fixed(x)} ${fixed(y)} ${fixed(z)}`);
      }
  return `${lines.join("\n")}\n`;
}

/** `v.toFixed(6)`, with the clipped ends (every clipped channel) said at once. */
const fixed = (v: number) => (v === 0 ? "0.000000" : v === 1 ? "1.000000" : v.toFixed(6));

/** `.cube`s read this process, by the hash of their text. */
const parsed = new Map<string, Lut>();
/** Files already made this process, by grade and LUTs. */
const made = new Map<string, string>();

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** A `.cube` read and parsed, with the hash of its text; parsed once per content. */
function readLut(file: string): { lut: Lut; hash: string } {
  const text = readFileSync(file, "utf8");
  const hash = sha(text);
  let lut = parsed.get(hash);
  if (!lut) {
    lut = parseCube(text);
    if (parsed.size > 100) parsed.clear();
    parsed.set(hash, lut);
  }
  return { lut, hash };
}

/** `g`'s library LUT, `<luts>/<g.lut>.cube`, or an error naming what's missing. */
function libraryLut(g: Grade, luts?: string): { lut: Lut; hash: string } | undefined {
  if (!g.lut) return;
  if (!LUT_NAME.test(g.lut)) throw new Error(`"${g.lut}" isn't a LUT name`);
  if (!luts) throw new Error(`the grade's LUT "${g.lut}" needs the LUT library`);
  const file = join(luts, `${g.lut}.cube`);
  if (!existsSync(file))
    throw new Error(`the grade's LUT "${g.lut}" isn't in the library: ${file}`);
  return readLut(file);
}

/**
 * Where `gradeLut` puts the LUTs it bakes: the temp folder until the engine
 * names its cache, `<home>/cache/grades`, where `install/cache.ts` holds them
 * to a size (about 1 MB each at 33 points, 8 MB at 65, one per grade the page
 * drags through, #620).
 */
let bakeDir = tmpdir();
export const bakeInto = (dir: string) => {
  bakeDir = dir;
};

/**
 * `part` moved to `file`. On Windows the move fails with EPERM (or EEXIST)
 * when another bake of the same text got there first; `file` is named by
 * the hash of that text, so it's the same file, and `part` just goes.
 */
export function settle(part: string, file: string, rename = renameSync): void {
  try {
    rename(part, file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if ((code !== "EPERM" && code !== "EEXIST") || !existsSync(file)) throw e;
    rmSync(part, { force: true });
  }
}

/** Whether `file` is there, marked used now if it is. */
function used(file: string): boolean {
  const now = new Date();
  try {
    utimesSync(file, now, now);
    return true;
  } catch {
    return existsSync(file);
  }
}

/**
 * Whether `g` needs the fine LUT, 65 points a side read with tetrahedral
 * interpolation: a curve against hue changes colour faster than 33 points
 * can follow (p99 ΔE2000 2.6 for narrow ones, docs/COLOUR.md §4). Every
 * other grade stays 33 points, trilinear, so an old render doesn't change.
 * ponytail: any hue curve counts, broad ones too (0.85 at 33); judge each
 * curve's steepness if the 400 ms bake bites.
 */
export const fine = (g: Grade) => Boolean(g.hueHue.trim() || g.hueSat.trim() || g.hueLuma.trim());

/**
 * `g`'s LUT as a file in `dir`, named by the hash of its text, so a change
 * to the maths makes a new file. `looks` is the folder of the looks' `.cube`s,
 * `luts` the user's library. A grade is baked once a process: by its colour
 * settings (not the finishing, which isn't in the LUT) and its library LUT's
 * contents, so a LUT saved again under the same name bakes again. A file
 * found again is marked used, so the cache's trim keeps it.
 */
export function gradeLut(g: Grade, looks?: string, dir = bakeDir, luts?: string): string {
  const lookFile = g.look && looks ? join(looks, `${g.look}.cube`) : undefined;
  const lib = libraryLut(g, luts);
  const colour = Object.entries(g).filter(([k]) => !(FINISH_KEYS as string[]).includes(k));
  const key = JSON.stringify([colour, lookFile, lib?.hash, dir]);
  const known = made.get(key);
  if (known && used(known)) return known;
  const look = lookFile ? readLut(lookFile).lut : undefined;
  const text = cube(g, look, fine(g) ? 65 : 33, lib?.lut);
  const file = join(dir, `mockingbird-grade-${sha(text).slice(0, 12)}.cube`);
  if (!used(file)) {
    mkdirSync(dir, { recursive: true });
    // Its own temp name, so two makers at once don't write one file.
    const part = `${file}.${process.pid}-${Date.now()}.part`;
    writeFileSync(part, text);
    settle(part, file);
  }
  if (made.size > 1000) made.clear();
  made.set(key, file);
  return file;
}

/** A path escaped for a filter graph, as `apps/daemon/src/inspect/probe.ts` escapes one. */
const quoted = (path: string) =>
  path.replace(/[\\':]/g, (c) => `\\${c}`).replace(/[\\'[\],;]/g, (c) => `\\${c}`);

/**
 * How a clip with `input` is read to RGB, as `scale` options: its YUV matrix
 * (Apple Log is BT.2020, the rest BT.709) and, for log, video range whatever
 * the file's tag says. The log curves take the file's code values, and a
 * camera writes those as they are in a file tagged full range too (#620).
 */
export const inputDecode = (input: Grade["input"]): string =>
  `in_color_matrix=${input === "applelog" ? "bt2020" : "bt709"}${input === "rec709" ? "" : ":in_range=tv"}`;

/**
 * The filters that apply a grade's LUT: the picture to RGB as `inputDecode`
 * says, the
 * LUT read with `interp`, `finish` (the finishing filters, on the same
 * 16-bit RGB), and back to BT.709 YUV, labelled so; with `rgb`, it stays
 * on the 16-bit RGB.
 */
export function gradeFilter(
  lut: string,
  input: Grade["input"],
  finish = "",
  interp: "trilinear" | "tetrahedral" = "trilinear",
  rgb = false,
): string {
  return [
    `scale=${inputDecode(input)}`,
    "format=gbrp16le",
    `lut3d=file=${quoted(lut)}:interp=${interp}`,
    finish,
    ...(rgb
      ? []
      : [
          "scale=out_color_matrix=bt709:out_range=tv",
          "format=yuv420p",
          "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv",
        ]),
  ]
    .filter(Boolean)
    .join(",");
}

export type GradedOptions = {
  /** The user's LUT library, where `g.lut` is found (`<home>/luts`). */
  luts?: string;
  /** The picture's width where the filters run, for the finishing radii; 1920 if not given. */
  width?: number;
  /** Keeps the finishing's graph labels apart between clips in one graph. */
  tag?: string;
  /** End on the 16-bit RGB, to read the picture as numbers, not on 8-bit YUV for a file. */
  rgb?: boolean;
};

/** The filters for grade `g`, its LUT baked if it isn't yet, then its finishing. */
export function graded(g: Grade, looks?: string, opts: GradedOptions = {}): string {
  const finish = finishFilter(
    Object.fromEntries(FINISH_KEYS.map((k) => [k, g[k]])) as Pick<
      Grade,
      (typeof FINISH_KEYS)[number]
    >,
    { width: opts.width ?? 1920, tag: opts.tag ?? "g" },
  );
  const interp = fine(g) ? "tetrahedral" : "trilinear";
  return gradeFilter(gradeLut(g, looks, bakeDir, opts.luts), g.input, finish, interp, opts.rgb);
}
