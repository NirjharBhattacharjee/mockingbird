import type { Workspace } from "@mockingbird/store";
import { keyOf, lasts, read, recall } from "./probe.ts";

/**
 * How long each file in a project's library plays, kept by its path, size and times, so a start
 * doesn't run ffprobe on every file again (#943). Only a length that was read is kept: a file that
 * couldn't be is tried again at the next start.
 */
const key = (project: string) => `library-lengths:${project}`;
/** What `lengths` were read by. For a stream whose clock starts again, 1 had one recording's (#1232), and 2 gaps it doesn't have (#1231). */
const BY = 3;

export function lengthsIn(ws: Workspace, project: string) {
  const as = (lengths: Record<string, number>) => JSON.stringify({ by: BY, lengths });
  const was = ws.setting(key(project)) ?? as({});
  try {
    const kept = JSON.parse(was);
    if (kept.by === BY) recall(kept.lengths);
  } catch {
    // Damaged: each file is read again, and what's kept is written anew.
  }
  const now: [file: string, seconds: number][] = [];
  return {
    /** The length of the file at `path`, undefined when it has none or can't be read. */
    async of(path: string): Promise<number | undefined> {
      const file = keyOf(path);
      const got = await read(path);
      if (got?.streams && got.seconds && lasts(path)) now.push([file, got.seconds]);
      return got?.seconds;
    },
    /** Keeps the lengths asked for in place of what was kept, so a file moved, deleted or replaced leaves nothing. */
    keep(): void {
      // In one order, whichever was read first, so a listing with nothing new writes nothing.
      const json = as(Object.fromEntries(now.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
      if (json === was) return;
      try {
        ws.setSetting(key(project), json);
      } catch (error) {
        // Only kept to be quicker next time: a full disk doesn't stop the library being listed.
        console.error(`mockingbird: lengths not kept: ${(error as Error).message}`);
      }
    },
  };
}
