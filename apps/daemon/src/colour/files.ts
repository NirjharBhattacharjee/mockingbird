/**
 * The LUT library's files (#565, docs/COLOUR.md §10): reads `.cube`, `.3dl`,
 * Hald CLUT images and CDL files into the library or into grade settings,
 * writes a grade as a `.cube` or a CDL, and makes the identity Hald image
 * for another app to grade. The maths is `packages/grade/src/interchange.ts`;
 * this is the file reading and ffmpeg.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import { GRADE_DEFAULTS, type Grade, LUT_NAME } from "@mockingbird/grade";
import { cube, parseCube } from "@mockingbird/grade/bake";
import {
  CANONICAL,
  type Cdl,
  gradeCdl,
  haldIdentity,
  haldLevel,
  lutFn,
  read3dl,
  readCdl,
  readCube,
  readHald,
  writeCdl,
  writeCube,
} from "@mockingbird/grade/interchange";
import { spawn } from "@mockingbird/motion/children";
import { LOOKS, userLuts } from "../guide.ts";
import { probe } from "../inspect/probe.ts";
import { png } from "../png.ts";
import { requireFile } from "../runtime.ts";
import { listLuts, lutPath, saveLut } from "./library.ts";

const run = async (args: string[], what: string) => {
  const proc = spawn(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, why, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`ffmpeg couldn't ${what}: ${why.trim()}`);
  return out;
};

/** The grade settings of a CDL that aren't the identity. */
const settings = (cdl: Cdl): Partial<Grade> =>
  Object.fromEntries(
    Object.entries(cdl).filter(([k, v]) => v !== GRADE_DEFAULTS[k as keyof Grade]),
  );

/** A library name from a file's name: lower case, digits and dashes. */
function nameFrom(path: string): string {
  const name = basename(path, extname(path))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!LUT_NAME.test(name))
    throw new Error(`Give \`name\`: nothing in "${basename(path)}" makes a LUT name.`);
  return name;
}

export type Imported =
  | { kind: "lut"; name: string; path: string; format: string; from: number | string }
  | { kind: "cdl"; corrections: { id: string; settings: Partial<Grade> }[] };

const CDL_FILES = [".cdl", ".cc", ".ccc", ".edl"];
const IMAGES = [".png", ".tif", ".tiff"];

/**
 * Reads `path` by its extension. A LUT (`.cube`, `.3dl`, a Hald CLUT image)
 * is saved to the library as a 33-point `.cube` named `name` (the file's name
 * if not given), replacing one of that name; a CDL (`.cdl`, `.cc`, `.ccc`, an
 * `.edl`) is returned as grade settings, one set for each correction's id.
 */
export async function importFile(path: string, name?: string, dir = userLuts()): Promise<Imported> {
  const ext = extname(path).toLowerCase();
  if (CDL_FILES.includes(ext))
    return {
      kind: "cdl",
      corrections: readCdl(readFileSync(path, "utf8")).map((c) => ({
        id: c.id,
        settings: settings(c.cdl),
      })),
    };
  const target = name ?? nameFrom(path);
  lutPath(target, dir); // a bad name fails before any work
  let f: ReturnType<typeof lutFn>;
  let from: number | string;
  if (ext === ".cube") {
    const text = readFileSync(path, "utf8");
    f = readCube(text);
    from = text.match(/^LUT_3D_SIZE\s+(\d+)/m)?.[1] ?? "1D";
  } else if (ext === ".3dl") {
    const lut = read3dl(readFileSync(path, "utf8"));
    f = lutFn(lut);
    from = lut.size;
  } else if (IMAGES.includes(ext)) {
    // Read in the file's own depth: 8 bits widened as v * 257 stay recognisably 8-bit, which ffmpeg's own widening doesn't.
    const deep = /48|64|16|12|10/.test((await probe(path)).pix);
    const bytes = await run(
      [
        "-i",
        path,
        "-an",
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        deep ? "rgb48le" : "rgb24",
        "-",
      ],
      `read ${path}`,
    );
    const pixels = deep
      ? new Uint16Array(bytes)
      : Uint16Array.from(new Uint8Array(bytes), (v) => v * 257);
    const side = Math.round(Math.sqrt(pixels.length / 3));
    const level = haldLevel(side);
    if (!level || side * side * 3 !== pixels.length)
      throw new Error(
        `${basename(path)} isn't a Hald CLUT: a square image, 512 pixels across at level 8 (made by \`color_lut\` hald).`,
      );
    f = readHald(pixels, side);
    from = level ** 2;
  } else
    throw new Error(
      `Can't read a ${ext || "file with no extension"}: .cube, .3dl, a Hald CLUT .png or .tif, or a CDL (${CDL_FILES.join(", ")}).`,
    );
  const file = saveLut(target, writeCube(f, target), dir);
  return { kind: "lut", name: target, path: file, format: ext.slice(1), from };
}

/** `grade`'s colour part as a `.cube`'s text: everything the LUT holds, its library LUT included, without the finishing. */
export const gradeCube = (grade: Grade, size = CANONICAL): string =>
  cube(
    grade,
    grade.look ? parseCube(readFileSync(`${LOOKS}/${grade.look}.cube`, "utf8")) : undefined,
    size,
    grade.lut ? parseCube(readFileSync(lutPath(grade.lut, userLuts()), "utf8")) : undefined,
  );

/**
 * Writes `grade` to `path` as a `.cube` (`format: "cube"`, `size` points a
 * side) or a CDL (`.cc`, `.ccc` or `.cdl`). A CDL holds only slope, offset,
 * power and saturation: a grade that sets more is refused with what it sets,
 * unless `force`, which writes the CDL part and says what it left out.
 */
export function exportGrade(
  grade: Grade,
  path: string,
  format: "cube" | "cdl",
  { size = CANONICAL, force = false } = {},
): { path: string; left: string[] } {
  mkdirSync(dirname(path), { recursive: true });
  const ext = extname(path).toLowerCase();
  const finishing = ["grain", "halation", "bloom", "vignette", "diffusion", "sharpen"] as const;
  if (format === "cube") {
    if (ext !== ".cube") throw new Error(`A .cube is written to a path ending .cube; got ${path}.`);
    writeFileSync(path, gradeCube(grade, size));
    return { path, left: finishing.filter((k) => grade[k] !== GRADE_DEFAULTS[k]) };
  }
  if (![".cc", ".ccc", ".cdl"].includes(ext))
    throw new Error(`A CDL is written to a path ending .cc, .ccc or .cdl; got ${path}.`);
  const { cdl, extra } = gradeCdl(grade);
  if (extra.length && !force)
    throw new Error(
      `A CDL holds slope, offset, power and saturation only, and this grade also sets ${extra.join(", ")}. Export it as a .cube, or pass force: true to write just the CDL part.`,
    );
  writeFileSync(path, writeCdl(basename(path, ext), cdl, ext.slice(1) as "cc" | "ccc" | "cdl"));
  return { path, left: extra };
}

/** `rgb` (8-bit, `side` by `side`) as a PNG. */
function rgbPng(rgb: Uint8Array, side: number): Uint8Array {
  const stride = side * 3;
  const raw = new Uint8Array(side * (stride + 1)); // each row after a 0 filter byte
  for (let y = 0; y < side; y++)
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return png({ width: side, height: side }, raw);
}

/** The identity Hald CLUT at `level` (`level`³ pixels a side, 8 bits) as a PNG: grade it in another app, then import it. */
export function haldFile(path: string, level = 8): string {
  if (extname(path).toLowerCase() !== ".png")
    throw new Error(`A Hald CLUT is written to a .png; got ${path}.`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, rgbPng(haldIdentity(level), level ** 3));
  return path;
}

/** What `color_lut` was asked for. An argument that can be wrong is only looked at by the `op` that needs it. */
export type LutJob = {
  op: string;
  path: string;
  name?: string;
  grade?: () => Grade;
  format: unknown;
  size: () => number;
  force: boolean;
  level: () => number;
};

/** `color_lut`'s four jobs, and what each replies. */
export async function lutJob(job: LutJob): Promise<object> {
  const { op, format } = job;
  const needPath = () => {
    if (!job.path) throw new Error(`${op} needs a \`path\`.`);
    return resolve(job.path);
  };
  switch (op) {
    case "list":
      return { luts: listLuts(), folder: userLuts() };
    case "import": {
      const r = await importFile(requireFile(needPath(), "File"), job.name);
      return r.kind === "lut"
        ? { ...r, use: `{name: "grade", lut: "${r.name}"}, with lutMix to take some back` }
        : {
            ...r,
            use: "each one's settings in a clip's grade effect: edit {op:'set', id, effects:[..., {name:'grade', ...settings}]}",
          };
    }
    case "export": {
      if (format !== "cube" && format !== "cdl")
        throw new Error("export needs `format`: cube or cdl.");
      if (!job.grade) throw new Error("export needs the `grade` to write.");
      const done = exportGrade(job.grade(), needPath(), format, {
        size: job.size(),
        force: job.force,
      });
      return { wrote: done.path, ...(done.left.length ? { left_out: done.left } : {}) };
    }
    case "hald": {
      const level = job.level();
      return {
        wrote: haldFile(needPath(), level),
        level,
        how: "Grade this image in another app with the look you want, save it as a PNG at the same size with no scaling or compression artefacts, then `import` it.",
      };
    }
    default:
      throw new Error("op must be list, import, export or hald.");
  }
}
