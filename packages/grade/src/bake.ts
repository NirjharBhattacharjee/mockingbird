/**
 * A grade baked into one `.cube`, 33 points a side or 65 (docs/COLOUR.md), the way
 * `inspect/hdr.ts` bakes its HDR LUT: plain TypeScript, a file in the temp
 * folder named by the hash of what's in it, no network. `render`, `scopes`
 * and the page's still all apply it with the one filter `gradeFilter` makes,
 * so what the page shows is what the render makes.
 *
 * Its own entry (`@mockingbird/grade/bake`), apart from the contract, because
 * it writes files: the page imports the contract through `packages/wire`.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cdl, cdlOff } from "./cdl.ts";
import { finishFilter } from "./finish.ts";
import { FINISH_KEYS, type Grade, LUT_NAME } from "./index.ts";
import { apply, DECODE, TO_709, type V3 } from "./inputs.ts";
import { oklabOff, oklabStages } from "./secondary.ts";
import { tone, toneCurve, toneOff } from "./tone.ts";

/** A parsed `.cube`: `size` points a side, red changing fastest. */
export type Lut = { size: number; data: Float64Array };

export function parseCube(text: string): Lut {
  const size = Number(text.match(/^LUT_3D_SIZE\s+(\d+)/m)?.[1]);
  const rows = text.split("\n").filter((l) => /^\s*[-\d.]/.test(l));
  const data = new Float64Array(rows.flatMap((l) => l.trim().split(/\s+/).map(Number)));
  if (!(size >= 2) || data.length !== size ** 3 * 3) throw new Error("not a 3D .cube");
  return { size, data };
}

/** `lut` at `c` (0-1 each), interpolated between its eight nearest points. */
export function sample({ size, data }: Lut, c: V3): V3 {
  const n = size - 1;
  const at = c.map((v) => Math.min(n, Math.max(0, v * n)));
  const lo = at.map((v) => Math.min(n - 1, Math.floor(v)));
  const t = at.map((v, i) => v - (lo[i] as number));
  const out: V3 = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    const d = [k & 1, (k >> 1) & 1, (k >> 2) & 1];
    let w = 1;
    for (let i = 0; i < 3; i++) w *= d[i] ? (t[i] as number) : 1 - (t[i] as number);
    if (!w) continue;
    const [r, g, b] = d.map((x, i) => (lo[i] as number) + x);
    const p = (((b as number) * size + (g as number)) * size + (r as number)) * 3;
    for (let i = 0 as 0 | 1 | 2; i < 3; i++) out[i] += w * (data[p + i] as number);
  }
  return out;
}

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

/** What `gradePixel` builds once a grade: each stage's function, absent when it's at its default. */
type Stages = {
  cdl: boolean;
  tone?: (y: number) => number;
  master?: (x: number) => number;
  curves: (((x: number) => number) | undefined)[];
  oklab?: (c: V3) => V3;
};
const built = new WeakMap<Grade, Stages>();
function stagesOf(g: Grade): Stages {
  let s = built.get(g);
  if (!s) {
    s = {
      cdl: !cdlOff(g),
      tone: toneOff(g) ? undefined : toneCurve(g),
      master: curveOf(g.curve),
      curves: [curveOf(g.curveR), curveOf(g.curveG), curveOf(g.curveB)],
      oklab: oklabOff(g) ? undefined : oklabStages(g),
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
  let c: V3 = [...rgb];
  const log = g.input !== "rec709";
  const light = g.exposure !== 0 || g.temperature !== 0 || g.tint !== 0;
  if (log || light) {
    if (g.input === "rec709") c = c.map((v) => v ** 2.4) as V3;
    else {
      const decode = DECODE[g.input];
      c = apply(TO_709[g.input], c.map(decode) as V3);
    }
    if (light) {
      const [k, m] = [g.temperature / 100, g.tint / 100];
      const gains: V3 = [2 ** (0.5 * k), 2 ** (-0.5 * m), 2 ** (-0.5 * k)];
      const norm = 0.2126 * gains[0] + 0.7152 * gains[1] + 0.0722 * gains[2];
      c = C.map((i) => (c[i] * gains[i] * 2 ** g.exposure) / norm) as V3;
    }
    c = c.map((v) => (log ? filmic(v) : Math.max(0, v)) ** (1 / 2.4)) as V3;
  }
  if (st.cdl) c = cdl(c, g);
  const ch = ["R", "G", "B"] as const;
  c = C.map((i) => {
    let v = c[i];
    const lift = g.liftM + g[`lift${ch[i]}`];
    const gain = g.gainM * g[`gain${ch[i]}`];
    const gamma = g.gammaM * g[`gamma${ch[i]}`];
    const offset = g.offsetM + g[`offset${ch[i]}`];
    if (lift) v += lift * (1 - v);
    if (gain !== 1) v *= gain;
    if (gamma !== 1 && v > 0) v **= 1 / gamma;
    if (offset) v += offset;
    if (g.contrast !== 1) v = (v - g.pivot) * g.contrast + g.pivot;
    return v;
  }) as V3;
  if (st.tone) c = tone(c, st.tone);
  const { master, curves } = st;
  if (master || curves.some(Boolean))
    c = C.map((i) => {
      const v = master ? master(clamp(c[i])) : c[i];
      const f = curves[i];
      return f ? f(clamp(v)) : v;
    }) as V3;
  if (st.oklab) c = st.oklab(c);
  if (g.saturation !== 1) {
    const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    c = c.map((v) => y + g.saturation * (v - y)) as V3;
  }
  c = c.map(clamp) as V3;
  for (const [lut, mix] of [
    [lib, g.lutMix],
    [look, g.lookMix],
  ] as const)
    if (lut && mix) {
      const l = sample(lut, c);
      c = C.map((i) => c[i] + mix * (l[i] - c[i])) as V3;
    }
  return c;
}

/** `g` as a `.cube`'s text, `size` points a side; `lib` is its library LUT, read. */
export function cube(g: Grade, look?: Lut, size = 33, lib?: Lut): string {
  const lines = ['TITLE "mockingbird grade"', `LUT_3D_SIZE ${size}`];
  const n = size - 1;
  for (let b = 0; b <= n; b++)
    for (let gr = 0; gr <= n; gr++)
      for (let r = 0; r <= n; r++)
        lines.push(
          gradePixel([r / n, gr / n, b / n], g, look, lib)
            .map((v) => v.toFixed(6))
            .join(" "),
        );
  return `${lines.join("\n")}\n`;
}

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
 * contents, so a LUT saved again under the same name bakes again.
 * ponytail: files stay in the temp folder (about 1 MB each, one per grade
 * the page drags through) for the system to clear; prune them if that bites.
 */
export function gradeLut(g: Grade, looks?: string, dir = tmpdir(), luts?: string): string {
  const lookFile = g.look && looks ? join(looks, `${g.look}.cube`) : undefined;
  const lib = libraryLut(g, luts);
  const colour = Object.entries(g).filter(([k]) => !(FINISH_KEYS as string[]).includes(k));
  const key = JSON.stringify([colour, lookFile, lib?.hash, dir]);
  const known = made.get(key);
  if (known && existsSync(known)) return known;
  const look = lookFile ? readLut(lookFile).lut : undefined;
  const text = cube(g, look, fine(g) ? 65 : 33, lib?.lut);
  const file = join(dir, `mockingbird-grade-${sha(text).slice(0, 12)}.cube`);
  if (!existsSync(file)) {
    // Its own temp name, so two makers at once don't write one file.
    const part = `${file}.${process.pid}-${Date.now()}.part`;
    writeFileSync(part, text);
    renameSync(part, file);
  }
  if (made.size > 1000) made.clear();
  made.set(key, file);
  return file;
}

/** A path escaped for a filter graph, as `apps/daemon/src/inspect/probe.ts` escapes one. */
const quoted = (path: string) =>
  path.replace(/[\\':]/g, (c) => `\\${c}`).replace(/[\\'[\],;]/g, (c) => `\\${c}`);

/** The YUV matrix a clip with log `input` is decoded with: Apple Log is BT.2020, the rest BT.709. */
export const inputMatrix = (input: Grade["input"]): "bt709" | "bt2020" =>
  input === "applelog" ? "bt2020" : "bt709";

/**
 * The filters that apply a grade's LUT: the picture to RGB with its YUV
 * matrix spelled out (Rec.2020 for Apple Log, Rec.709 for the rest), the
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
    `scale=in_color_matrix=${inputMatrix(input)}`,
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
  return gradeFilter(gradeLut(g, looks, tmpdir(), opts.luts), g.input, finish, interp, opts.rgb);
}
