import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { apply, check, type Gaps, outline, type Project, sayYes, type Words } from "./index.ts";
import { NEWER, UnknownField } from "./read.ts";
import { checkFonts } from "./text.ts";

/** The project file on disk: reading it, saving it whole, and `edit`, which does both. */

const empty = (): Project => ({ version: 1, clips: [], texts: [], inserts: [], audio: [] });

/**
 * The project in `file`, or a new empty one if there's no file. `notes` says
 * what was fixed in an older file to read it; `edit` saves the fix.
 */
export function load(file: string): { project: Project; created: boolean; notes: string[] } {
  if (!existsSync(file)) return { project: empty(), created: true, notes: [] };
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} isn't JSON: ${(error as Error).message}`);
  }
  const notes: string[] = [];
  try {
    return { project: check(json, notes), created: false, notes };
  } catch (error) {
    const newer = error instanceof UnknownField ? `. ${NEWER}` : "";
    throw new Error(`${file}: ${(error as Error).message}${newer}`);
  }
}

/** Why a write failed, in words, without the temp file's name in it. */
const why = (error: unknown): string => {
  const code = (error as { code?: string }).code;
  if (code === "ENOTDIR" || code === "EEXIST") return "a folder on its path is a file";
  if (code === "EACCES" || code === "EPERM") return "permission denied";
  if (code === "EROFS") return "the disk is read-only";
  if (code === "ENOSPC") return "the disk is full";
  return code ?? (error as Error).message;
};

/**
 * `temp` renamed over `file`. Windows refuses while anything has `file` open
 * (the workspace reading it, a virus scanner), so there it's tried again for
 * about a second before giving up (#1237, #1239).
 */
export function renameOver(
  temp: string,
  file: string,
  rename = renameSync,
  platform: string = process.platform,
): void {
  for (let attempt = 1; ; attempt++) {
    try {
      rename(temp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const held = code === "EPERM" || code === "EACCES" || code === "EBUSY";
      if (platform !== "win32" || !held || attempt === 20) throw error;
      Bun.sleepSync(50);
    }
  }
}

/**
 * Writes `p` to `file` whole or not at all: a crash halfway leaves the old
 * file. Makes the file's folders if they aren't there. With `was`, the file
 * keeps the time it had then, unless something has changed it since.
 */
export function save(
  file: string,
  p: Project,
  was?: Stats,
  rename?: typeof renameSync,
  platform?: string,
): void {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temp, `${JSON.stringify(p, null, 2)}\n`);
    if (was && statSync(file, { throwIfNoEntry: false })?.mtimeMs === was.mtimeMs) {
      try {
        utimesSync(temp, was.atimeMs / 1000, was.mtimeMs / 1000);
      } catch {} // it can't be set: older renders say they're from before the last change
    }
    renameOver(temp, file, rename, platform);
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // Nothing was written, or it can't be removed; the failure to report is the first one.
    }
    throw new Error(`Can't save the project to ${file}: ${why(error)}.`);
  }
}

/**
 * `ops` applied to the project in `file` (made if it isn't there) and saved,
 * then its outline. No ops only reads it. `words` is needed for cut_words,
 * and `gaps` lets its cuts land in the silences. A font the ops give a text
 * or the captions has to be there, pinned or in the project's library.
 */
export function edit(file: string, ops: unknown[], words?: Words, gaps?: Gaps): string {
  const { project, created, notes: read } = load(file);
  // ponytail: no lock, so two edits of one file at once keep the last one's; a lock file if agents start doing that.
  const { project: next, notes } = apply(project, ops, words, gaps);
  checkFonts(file, project, next);
  if (ops.length || created) save(file, next);
  return [...(created ? [`Made ${file}.`] : []), ...read, ...notes, outline(next, file)].join("\n");
}

/**
 * Saves the user's yes to the graphics of the project in `file` (#964), and whether it was new.
 * The file keeps its time: a yes changes nothing in the picture, and the workspace calls a
 * render older than its project file out of date (#403).
 */
export function saveYes(file: string): boolean {
  const was = statSync(file, { throwIfNoEntry: false });
  const { project, created } = load(file);
  if (!was || created) {
    throw new Error(`The project ${file} is gone, so nothing was saved or rendered.`);
  }
  const ops = sayYes(project);
  if (!ops.length) return false;
  save(file, apply(project, ops).project, was);
  return true;
}
