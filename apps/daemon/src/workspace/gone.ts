import { statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { LUT_NAME } from "@mockingbird/grade";
import type { Project } from "@mockingbird/timeline";
import { lutPath } from "../colour/library.ts";
import { isThere } from "../runtime.ts";

/** The files a video uses that aren't there any more, by name (#909): a clip moved or deleted outside mockingbird. */

/** Every file of `p`, the project in `file`, that's gone: each name once, in the order they're used. */
export function goneFrom(p: Project, file: string): string[] {
  const paths = [...p.clips, ...p.inserts, ...p.audio].flatMap((x) => (x.path ? [x.path] : []));
  const files = new Set(paths.map((path) => resolve(dirname(file), path)));
  return [...new Set([...files].filter((f) => isThere(f) === false).map((f) => basename(f)))];
}

/** The library LUTs the grades of `p` name, each once: a render reads no other. */
export function lutsOf(p: Project): string[] {
  const effects = [...p.clips, ...p.inserts, ...(p.adjust ?? [])].flatMap((x) => x.effects ?? []);
  const luts = new Set(effects.flatMap((e) => (e.name === "grade" && e.lut ? [e.lut] : [])));
  return [...luts].filter((l): l is string => typeof l === "string" && LUT_NAME.test(l));
}

/** Those the library has, each with its file's size and time: another LUT under its name has another (#1224). */
export const lutMarks = (p: Project): Record<string, string> =>
  Object.fromEntries(
    lutsOf(p).flatMap((l) => {
      const file = lutPath(l);
      const s = isThere(file) ? statSync(file, { throwIfNoEntry: false }) : undefined;
      return s ? [[l, `${s.size}-${s.mtimeMs}`]] : [];
    }),
  );

/** Those the library hasn't got (#1191). */
export const lutsGoneFrom = (p: Project) => lutsOf(p).filter((l) => isThere(lutPath(l)) === false);
