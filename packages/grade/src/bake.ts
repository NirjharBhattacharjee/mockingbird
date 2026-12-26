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
import { createHash, randomUUID } from "node:crypto";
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
import { finishFilter } from "./finish.ts";
import { FINISH_KEYS, fine, type Grade, LUT_NAME, SMALL } from "./index.ts";
import { type Lut, parseCube } from "./lut.ts";
import { planes } from "./pixel.ts";

export { curveOf } from "./curve.ts";
export { type Lut, parseCube, sample } from "./lut.ts";
export { cube, gradePixel } from "./pixel.ts";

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
 * to a size (about 1 MB each at 33 points, 8 MB at 65, #620).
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

/** A baked grade: its `.cube` text, and its file's name, the hash of the text. */
export type Baked = { text: string; name: string };
/** The LUTs baked last, by grade, LUTs and size: up to 7.4 MB each, so only a few. */
const baked = new Map<string, Baked>();
export const BAKED_MAX = 4;
/** LUTs on their way in `bakeSoon`, so the live view and the still of one grade bake it once. */
const baking = new Map<string, Promise<Baked>>();

/** What `g` bakes from and the key it's known by: its colour settings (not the finishing, which isn't in the LUT) and its LUTs' contents. */
function recipe(g: Grade, looks: string | undefined, luts: string | undefined, size: number) {
  const lookFile = g.look && looks ? join(looks, `${g.look}.cube`) : undefined;
  const lib = libraryLut(g, luts);
  const colour = Object.entries(g).filter(([k]) => ![...FINISH_KEYS, "fitted"].includes(k));
  const key = JSON.stringify([colour, lookFile, lib?.hash, size]);
  const look = () => (lookFile ? readLut(lookFile).lut : undefined);
  return { key, parts: () => planes(g, look(), size, lib?.lut) };
}

/** `parts` as one text, kept under `key` with the newest `BAKED_MAX`. */
function keep(key: string, parts: string[]): Baked {
  const text = parts.join("");
  const b = { text, name: `mockingbird-grade-${sha(text).slice(0, 12)}` };
  baked.delete(key);
  baked.set(key, b);
  if (baked.size > BAKED_MAX) baked.delete(baked.keys().next().value as string);
  return b;
}

const sizeOf = (g: Grade) => (fine(g) ? 65 : SMALL);

/**
 * `g`'s LUT in memory, never on disk, for the page (#891): baked a plane at a
 * time with other requests answered between two, as a 65-point bake is 200 ms
 * of work (#894). `gradeLut` then finds it made.
 */
export async function bakeSoon(g: Grade, looks?: string, luts?: string, size = sizeOf(g)) {
  const { key, parts } = recipe(g, looks, luts, size);
  const known = baked.get(key) ?? baking.get(key);
  if (known !== undefined) return known;
  const made = (async () => {
    const done: string[] = [];
    for (const p of parts()) {
      done.push(p);
      await new Promise<void>((r) => setImmediate(r));
    }
    return keep(key, done);
  })().finally(() => baking.delete(key));
  baking.set(key, made);
  return made;
}

/**
 * `g`'s LUT as a file in `dir`, named by the hash of its text, so a change
 * to the maths makes a new file. `looks` is the folder of the looks' `.cube`s,
 * `luts` the user's library. A grade is baked once a process, so a LUT saved
 * again under the same name bakes again. A file found again is marked used,
 * so the cache's trim keeps it.
 */
export function gradeLut(g: Grade, looks?: string, dir = bakeDir, luts?: string): string {
  const { key, parts } = recipe(g, looks, luts, sizeOf(g));
  const known = made.get(key + dir);
  if (known && used(known)) return known;
  const { text, name } = baked.get(key) ?? keep(key, [...parts()]);
  const file = join(dir, `${name}.cube`);
  if (!used(file)) {
    mkdirSync(dir, { recursive: true });
    // Its own temp name, so two makers at once don't write one file.
    const part = `${file}.${process.pid}-${Date.now()}.part`;
    writeFileSync(part, text);
    settle(part, file);
  }
  if (made.size > 1000) made.clear();
  made.set(key + dir, file);
  return file;
}

/** `gradeLut` for the page: the same file, baked with other requests answered as it goes. */
export async function gradeLutSoon(g: Grade, looks?: string, luts?: string): Promise<string> {
  const known = made.get(recipe(g, looks, luts, sizeOf(g)).key + bakeDir);
  // The cache's trim, or a person, can have removed it since.
  if (!known || !existsSync(known)) await bakeSoon(g, looks, luts);
  return gradeLut(g, looks, bakeDir, luts);
}

/**
 * `text` as a file for one still, which its maker removes: a control being
 * dragged asks for several a second (#891). `.part` has the cache's trim
 * clear one a crash left.
 */
export function passingLut(text: string): string {
  mkdirSync(bakeDir, { recursive: true });
  const file = join(bakeDir, `mockingbird-moving.${randomUUID()}.part.cube`);
  writeFileSync(file, text);
  return file;
}

/** Where the LUT called `name` (`Baked`) is once it's kept. */
export const keptLut = (name: string) => join(bakeDir, `${name}.cube`);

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
  /** A LUT file already made for the grade, in place of the one `gradeLut` makes. */
  lut?: string;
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
  const lut = opts.lut ?? gradeLut(g, looks, bakeDir, opts.luts);
  return gradeFilter(lut, g.input, finish, interp, opts.rgb);
}
