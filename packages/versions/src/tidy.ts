import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { aside } from "./copy.ts";
import { projectOfSteps } from "./git.ts";
import { repoKey, runInRepo, type Steps } from "./steps.ts";

/**
 * Gives back the room a deleted thread's versions took (#1362): git keeps what they held until it's
 * told to let go of it. What any version, thread, or file about to be saved still names stays, and
 * so does all that's under an hour old, since a save under way may be about to name it.
 */

const HOUR = 3_600_000;
const git = (dir: string) => join(dir, ".git");
const note = (dir: string) => join(git(dir), "mockingbird-tidy");
/** A real folder, that can be looked at: what a link leads to isn't ours to clear. */
const isFolder = (path: string) => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

const noted = (dir: string) => {
  try {
    return readFileSync(note(dir), "utf8");
  } catch {
    return ""; // none yet, which is due
  }
};

/** Notes when the project at `dir` is next worth tidying: `Infinity` is once another thread is deleted. */
function next(dir: string, at: number): void {
  try {
    writeFileSync(note(dir), `${at}\n`);
  } catch (error) {
    console.error(`mockingbird: noting what to clear in ${dir}: ${(error as Error).message}`);
  }
}

/** A thread of the project at `dir` is about to be deleted: what it held can go in an hour. */
export const tidyLater = (dir: string) => next(dir, Date.now() + HOUR);

/**
 * Whether tidying the project at `dir` can free anything. It writes all the project's versions
 * again, over a second for 500 MB, so it isn't done at every start. One with no note is from
 * before this, and may hold what every thread deleted until now left.
 */
export function tidyDue(dir: string): boolean {
  if (!isFolder(git(dir))) return false;
  const at = Number(noted(dir));
  if (at === Number.POSITIVE_INFINITY) return false;
  const now = Date.now();
  return !(at > now && at <= now + HOUR); // later than that, the clock was wrong
}

/** Whether git left something in `objects` it would let go of once it's an hour old. */
const young = (objects: string, since: number) =>
  readdirSync(objects)
    .filter((name) => /^[0-9a-f]{2}$/.test(name))
    .some((name) =>
      readdirSync(join(objects, name)).some(
        (file) =>
          (lstatSync(join(objects, name, file), { throwIfNoEntry: false })?.mtimeMs ?? 0) > since,
      ),
    );

/** What git was still writing when it was stopped, as large as all the versions. `prune` clears only some. */
const PART = /^(\.tmp-\d+-pack-|tmp_)/;

/** Clears those in `packs` from before `since`, and says whether a later one is there. */
function clearParts(packs: string, since: number): boolean {
  let left = false;
  for (const name of readdirSync(packs)) {
    if (!PART.test(name)) continue;
    const s = lstatSync(join(packs, name), { throwIfNoEntry: false });
    if (!s?.isFile()) continue;
    if (s.mtimeMs > since) left = true;
    else rmSync(join(packs, name), { force: true });
  }
  return left;
}

/** The bytes free on the disk `path` is on: none when it can't say. */
function roomAt(path: string): number {
  try {
    const { bavail, bsize } = statfsSync(path);
    return bavail * bsize;
  } catch {
    return 0;
  }
}

/**
 * Pictures and video each whole: looking for what two of them share took 920 MB of memory for
 * 500 MB of pictures, and now 26. Text is still kept as what changed.
 */
const ALIKE = ["* -delta", ...["json", "html", "css", "js"].map((x) => `*.${x} delta`), ""];

/**
 * Tidies the project whose own folder is `dir`, in its queue. Only one git itself says is
 * mockingbird's, never on a guess, and nothing where git is linked elsewhere. Stopped anywhere, it
 * loses nothing, and the next one finishes it. Throws only when git can't say what `dir` is.
 */
export const tidy = (dir: string): Promise<void> => runInRepo(dir, tidySteps(dir));

function* tidySteps(dir: string): Steps<void> {
  const top = yield* projectOfSteps(dir);
  if (!top || repoKey(top) !== repoKey(dir)) return;
  const objects = join(git(top), "objects");
  const packs = join(objects, "pack");
  if (![git(top), objects, packs].every(isFolder)) return;
  // Threads an open that stopped part way moved out of git's sight: it would clear what they hold.
  if (existsSync(aside(top))) return;

  const from = Date.now();
  let whole = true;
  const run = function* (args: string[]): Steps<string> {
    const r = yield { dir: top, args };
    if (!r.ok) {
      whole = false;
      console.error(`mockingbird: tidying ${top}: git ${args.join(" ")}: ${r.err || "stopped"}`);
    }
    return r.out;
  };
  // All of it is written once more before the old goes: never into the last of the disk.
  const said = yield* run(["count-objects", "-v"]);
  const kb = [...said.matchAll(/^size(?:-pack)?: (\d+)$/gm)].reduce((n, m) => n + Number(m[1]), 0);
  if (whole && roomAt(objects) > 2 * 1024 * kb) {
    const how = join(git(top), "mockingbird-tidy-how");
    writeFileSync(how, ALIKE.join("\n"));
    // Never `gc`, which forgets a thread whose folder is away. Nor `--unpack-unreachable`, which
    // drops what's old while it packs: a file a thread took up again meanwhile was lost. All of it
    // is put beside the pack instead, and `prune` asks once more of each.
    yield* run(["-c", `core.attributesFile=${how}`, "repack", "-q", "-A", "-d"]);
  } else whole = false;
  yield* run(["prune", "--expire=1.hour.ago"]);
  const parts = clearParts(packs, from - HOUR);
  // One being deleted now, or within the hour, can still leave something: that's for a later start.
  if (!tidyDue(top)) return;
  const left = !whole || parts || young(objects, from - HOUR);
  next(top, left ? Date.now() + HOUR : Number.POSITIVE_INFINITY);
}
