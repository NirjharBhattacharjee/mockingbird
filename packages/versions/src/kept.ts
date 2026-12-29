import { copyFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import { gitFolder } from "./holds.ts";
import { unreadable } from "./told.ts";

/**
 * What a thread last kept (#1048), noted with its own git files: its version then, `id`, the
 * videos the project had this thread's copy of once it was done, and what each clip of its own
 * that no version holds was (`clips.ts`). The next keep takes only the
 * videos changed after that, so it never puts back an older copy of one another thread has
 * changed since. A thread with no note, from before this, goes by all it changed since it started.
 * `out` are the videos the user left out of a keep (#1186), by folder: the project hasn't got them,
 * and each later keep offers them again. `top` is the project's version that keep made, when it
 * replaced no one else's: it's no other thread's edit to warn of.
 */
export type Kept = { id: string; videos: string[]; clips: Clips; out?: string[]; top?: string };
/** Clips by name: size and time, and `shared` when the project had the same one by that name. */
export type Clips = Record<string, { size?: number; at?: number; shared?: boolean }>;

const file = (top: string) => join(gitFolder(top), "mockingbird-kept.json");

/**
 * The note of the thread at `top`; none when it can't be read, or names a version the thread hasn't
 * got. Throws when git can't say whether it has: taken for a thread with no note, the next keep
 * would put back what another thread has changed since (#1355).
 */
export function keptIn(top: string): Kept | undefined {
  const kept = noted(top);
  if (!kept) return;
  const has = git(top, ["merge-base", "--is-ancestor", kept.id, "HEAD"]);
  if (has.ok) return kept;
  if (has.no) return;
  // A version that isn't there at all is a complaint too, and this says that one without a word.
  const there = git(top, ["rev-parse", "-q", "--verify", `${kept.id}^{commit}`]);
  if (!there.no) throw unreadable(top, has.err);
}

function noted(top: string): Kept | undefined {
  try {
    const {
      id,
      videos,
      clips = {},
      out = [],
      top: made,
    } = JSON.parse(readFileSync(file(top), "utf8")) as Kept;
    if (!/^[0-9a-f]{40}$/.test(id) || !Array.isArray(videos)) return;
    if (
      !Array.isArray(out) ||
      !videos.every((v) => typeof v === "string") ||
      !clips ||
      typeof clips !== "object"
    )
      return;
    return { id, videos, clips, out, top: made };
  } catch {
    return;
  }
}

/** Notes a keep, once the project has it: stopped before this, the thread is as it was without. */
export function noteKept(top: string, kept: Kept): void {
  writeFileSync(`${file(top)}.tmp`, JSON.stringify(kept));
  renameSync(`${file(top)}.tmp`, file(top));
}

/** Gives a thread the note of the one it's made from, whose versions it starts with. */
export function copyKept(from: string, thread: string): void {
  try {
    copyFileSync(file(from), file(thread));
  } catch {
    // It has none.
  }
}
