import { statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { LUT_NAME } from "@mockingbird/grade";
import type { Project } from "@mockingbird/timeline";
import { lutPath } from "../colour/library.ts";

/** The files a video uses that aren't there any more, by name (#909): a clip moved or deleted outside mockingbird. */

/** A network share (`\\server\share` on Windows), never looked at: that would be a call out. */
export const share = (full: string) =>
  process.platform === "win32" && /^[\\/]{2}(?![?.][\\/][a-z]:)/i.test(full);

/** Whether a file is at `full`; a folder in its place isn't one. Undefined for one that can't be looked at, which isn't said to be gone. */
export function isThere(full: string): boolean | undefined {
  if (share(full)) return;
  try {
    return statSync(full, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return; // a folder on the way that can't be read
  }
}

/** Every file of `p`, the project in `file`, that's gone: each name once, in the order they're used. */
export function goneFrom(p: Project, file: string): string[] {
  const paths = [...p.clips, ...p.inserts, ...p.audio].flatMap((x) => (x.path ? [x.path] : []));
  const files = new Set(paths.map((path) => resolve(dirname(file), path)));
  return [...new Set([...files].filter((f) => isThere(f) === false).map((f) => basename(f)))];
}

/** The library LUTs the grades of `p` name that the library hasn't got (#1191), each once: a render reads no other. */
export function lutsGoneFrom(p: Project): string[] {
  const effects = [...p.clips, ...p.inserts, ...(p.adjust ?? [])].flatMap((x) => x.effects ?? []);
  const luts = new Set(effects.flatMap((e) => (e.name === "grade" && e.lut ? [e.lut] : [])));
  return [...luts].filter(
    (l): l is string => typeof l === "string" && LUT_NAME.test(l) && isThere(lutPath(l)) === false,
  );
}
