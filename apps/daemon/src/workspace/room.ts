import { type Dirent, lstatSync, readdirSync } from "node:fs";
import { lstat, readdir, readFile, readlink, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Workspace, WorkspaceThread } from "@mockingbird/store";
import { removeAll, tidy, tidyDue } from "@mockingbird/versions";
import { KINDS } from "../inspect/still-folder.ts";
import type { Drafts } from "./draft.ts";
import { remove, renders } from "./renders.ts";
import type { Runs } from "./runs.ts";

/**
 * Freeing the room threads take (#1362): what can be made again goes when a thread is settled, and
 * what a deleted one's versions held goes after it. All of it lets other requests in as it works.
 */

const tidying = new Set<string>();
let last: Promise<void> = Promise.resolve();

/**
 * Tidies the project at `dir` once those asked for before it are done: one at a time, and one that
 * hasn't started yet is enough for every thread deleted until it does. Never throws: the delete it
 * comes after has already succeeded.
 */
export function tidySoon(dir: string): Promise<void> {
  if (tidying.has(dir)) return last;
  tidying.add(dir);
  last = last.then(async () => {
    tidying.delete(dir);
    try {
      await tidy(dir);
    } catch (error) {
      console.error(`mockingbird: clearing what deleted threads left: ${(error as Error).message}`);
    }
  });
  return last;
}
/** Resolves once every tidying asked for so far has ended. */
export const tidied = () => last;

/** Tidies each project in the list with something to clear, archived ones too, until `stopping`. */
export async function tidyAll(ws: Workspace, stopping: () => boolean): Promise<void> {
  for (const { dir } of ws.projects(true)) {
    await Bun.sleep(0);
    if (stopping()) return;
    if (tidyDue(dir)) await tidySoon(dir);
  }
}

/** What names a file: an edit, a page and what it loads, notes and captions. */
const NAMES =
  /\.(json|html?|css|[cm]?[jt]sx?|svg|xml|fcpxml|edl|txt|md|srt|vtt|ass|cube|glsl|frag|vert)$/i;
/** A text bigger than this isn't read: it may name any still, so they all stay. */
const READ_MAX = 64 * 1024 * 1024;
const STILLS = new RegExp(`^(${KINDS.join("|")})-[A-Za-z0-9]{6}$`);

/** Which of `names` a file in `dir` holds, or a link leads to. Not one in a page's packages or a hidden folder. Throws when one can't be read. */
async function namedIn(dir: string, names: string[], out = new Set<string>()) {
  const see = (text: string) => {
    for (const name of names) if (text.includes(name)) out.add(name);
  };
  const inner: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory() && e.name !== "node_modules" && !e.name.startsWith(".")) inner.push(path);
    if (e.isSymbolicLink()) see(await readlink(path));
    if (!e.isFile() || !NAMES.test(e.name)) continue;
    if ((await lstat(path)).size > READ_MAX) throw new Error(`${path} is too big to read.`);
    see(await readFile(path, "utf8"));
  }
  for (const path of inner) await namedIn(path, names, out);
  return out;
}

/** The bytes under `path`, no link followed. What can't be looked at counts for nothing. */
async function bytesIn(path: string): Promise<number> {
  let all: Dirent[];
  try {
    all = await readdir(path, { withFileTypes: true });
  } catch {
    return 0;
  }
  let sum = 0;
  for (const e of all) {
    const at = join(path, e.name);
    if (e.isDirectory()) sum += await bytesIn(at);
    else sum += (await lstat(at).catch(() => undefined))?.size ?? 0;
  }
  return sum;
}

export function rooms({ ws }: { ws: Workspace }, turns: Runs, drafts: Drafts) {
  const sizes = new Map<string, { as: string; bytes: Promise<number> }>();

  /** Whether the thread `id` is settled, or its project archived, as asked now. */
  const away = (id: string) => {
    const t = ws.thread(id);
    return !!t && (t.archivedAt ?? ws.project(t.projectId)?.archivedAt) !== undefined;
  };
  /** Whether nothing works in it either. */
  const still = (id: string) => away(id) && !turns.running(id) && !drafts.rendering(id);

  /** The folders of stills in `top` that the edit in `dir` doesn't name: none when that can't be told. */
  async function unused(dir: string, top: string): Promise<string[]> {
    if (!lstatSync(top, { throwIfNoEntry: false })?.isDirectory()) return [];
    const all = readdirSync(top, { withFileTypes: true })
      .filter((e) => e.isDirectory() && STILLS.test(e.name))
      .map((e) => e.name);
    if (!all.length) return [];
    const named = await namedIn(dir, all);
    return all.filter((name) => !named.has(name));
  }

  return {
    /**
     * Clears what can be made again from a thread just put away: its previews (#426) and the stills
     * its edit doesn't use. A full video stays. Asked again before each: a thread brought back
     * meanwhile keeps what's left. Never throws, since the thread is put away already.
     */
    async clear(t: WorkspaceThread): Promise<void> {
      try {
        if (!away(t.id)) return;
        await drafts.stop(t.id);
        if (!still(t.id)) return;
        remove(t.dir, renders(t.dir));
        const top = join(t.dir, ".stills");
        for (const name of await unused(t.dir, top)) {
          if (!still(t.id)) return;
          await rm(join(top, name), { recursive: true, force: true }); // off the server's thread
          removeAll(join(top, name)); // what Bun leaves on an exFAT drive (#1370)
        }
      } catch (error) {
        console.error(`mockingbird: clearing a settled thread: ${(error as Error).message}`);
      } finally {
        sizes.delete(t.id);
      }
    },

    /**
     * The bytes in a thread's folder, kept while it's settled. Deleting it frees that much at most:
     * the project can have the same video on the same part of the disk.
     */
    size(t: WorkspaceThread): Promise<number> {
      const as = `${t.updatedAt} ${t.archivedAt}`;
      const had = sizes.get(t.id);
      if (had?.as === as) return had.bytes;
      const bytes = bytesIn(t.dir);
      if (t.archivedAt !== undefined) sizes.set(t.id, { as, bytes });
      return bytes;
    },
  };
}
