import { statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { Project } from "@mockingbird/timeline";

/** The files a video uses that aren't there any more, by name (#909): a clip moved or deleted outside mockingbird. */

/** A network share (`\\server\share` on Windows), never looked at: that would be a call out. */
export const share = (full: string) =>
  process.platform === "win32" && /^[\\/]{2}(?![?.][\\/][a-z]:)/i.test(full);

/** The name of the file at `path` (from `base`) when nothing is there. One that can't be looked at isn't said to be gone. */
export function goneName(base: string, path: string): string | undefined {
  const full = resolve(base, path);
  if (share(full)) return;
  try {
    return statSync(full, { throwIfNoEntry: false }) ? undefined : basename(full);
  } catch {
    return;
  }
}

/** Every file of `p`, the project in `file`, that's gone: each name once, in the order they're used. */
export function goneFrom(p: Project, file: string): string[] {
  const paths = [...p.clips, ...p.inserts, ...p.audio].flatMap((x) => (x.path ? [x.path] : []));
  return [...new Set([...new Set(paths)].flatMap((path) => goneName(dirname(file), path) ?? []))];
}
