import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { apply, check, type Gaps, outline, type Project, type Words } from "./index.ts";
import { checkFonts } from "./text.ts";

/** The project file on disk: reading it, saving it whole, and `edit`, which does both. */

const empty = (): Project => ({ version: 1, clips: [], texts: [], inserts: [], audio: [] });

/** The project in `file`, or a new empty one if there's no file. */
export function load(file: string): { project: Project; created: boolean } {
  if (!existsSync(file)) return { project: empty(), created: true };
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} isn't JSON: ${(error as Error).message}`);
  }
  try {
    return { project: check(json), created: false };
  } catch (error) {
    throw new Error(`${file}: ${(error as Error).message}`);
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
 * Writes `p` to `file` whole or not at all: a crash halfway leaves the old
 * file. Makes the file's folders if they aren't there.
 */
export function save(file: string, p: Project): void {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temp, `${JSON.stringify(p, null, 2)}\n`);
    renameSync(temp, file);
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
  const { project, created } = load(file);
  // ponytail: no lock, so two edits of one file at once keep the last one's; a lock file if agents start doing that.
  const { project: next, notes } = apply(project, ops, words, gaps);
  checkFonts(file, project, next);
  if (ops.length || created) save(file, next);
  return [...(created ? [`Made ${file}.`] : []), ...notes, outline(next, file)].join("\n");
}
