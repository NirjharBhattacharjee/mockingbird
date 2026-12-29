import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Glob } from "bun";

/** The calls that leave pictures to look at: `frames`, `scopes` with `images`, and `color_grade`'s sheets. */
export const KINDS = ["frames", "scopes", "grade"] as const;

/** How long the stills of a thread's earlier calls are kept: the newest calls', and the last hour's. */
const [CALLS, RECENT_MS] = [10, 3_600_000];

/** A thread's project files and pages, which can use a still as a picture. Not what's in its links. */
const USES = new Glob("**/*.{json,html,js,mjs,ts,css}");

/**
 * Those of `folders` that a project file or a page in `thread` names: their stills are in the
 * edit. All of them when one can't be read, since it may name any.
 */
function used(thread: string, folders: string[]): Set<string> {
  const named = new Set<string>();
  try {
    for (const file of USES.scanSync({ cwd: thread, onlyFiles: true })) {
      const text = readFileSync(join(thread, file), "utf8");
      for (const f of folders) if (text.includes(f)) named.add(f);
    }
  } catch {
    return new Set(folders);
  }
  return named;
}

/**
 * A new folder for a call's stills, named after its `kind`: in `thread`'s `.stills/`, a hidden folder that no version
 * holds and the page never lists, or the system's temp folder outside a thread. Older calls' are
 * cleared away, but for those the edit uses.
 */
export function stillFolder(thread?: string, kind: (typeof KINDS)[number] = "frames"): string {
  const top = thread && join(thread, ".stills");
  const there = top && lstatSync(top, { throwIfNoEntry: false });
  // A link there would lead the stills, and what's cleared away, somewhere else.
  if (!top || (there && !there.isDirectory()) || !lstatSync(thread, { throwIfNoEntry: false }))
    return mkdtempSync(join(tmpdir(), `mockingbird-${kind}-`));
  mkdirSync(top, { recursive: true });
  const old = readdirSync(top, { withFileTypes: true })
    .filter((e) => e.isDirectory() && KINDS.some((k) => e.name.startsWith(`${k}-`)))
    .map(({ name }) => ({
      name,
      at: statSync(join(top, name), { throwIfNoEntry: false })?.mtimeMs ?? 0,
    }))
    .sort((a, b) => b.at - a.at)
    .slice(CALLS - 1)
    .filter(({ at }) => Date.now() - at > RECENT_MS)
    .map(({ name }) => name);
  const keep = old.length ? used(thread, old) : undefined;
  for (const name of old)
    if (!keep?.has(name)) rmSync(join(top, name), { recursive: true, force: true });
  return mkdtempSync(join(top, `${kind}-`));
}
