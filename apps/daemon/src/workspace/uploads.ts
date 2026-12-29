import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Workspace } from "@mockingbird/store";
import { eachObject } from "@mockingbird/versions";
import { kindOf } from "@mockingbird/wire";
import { threadsHome } from "./projects.ts";

/**
 * Removes the files browsers sent (`<home>/uploads/<id>/`, from `upload`)
 * that nothing uses any more (#588). An agent can cut an attached file where
 * it is, so an upload can be the only copy of footage a video is made of:
 * one goes only when it's over a day old and no conversation, setting,
 * project or thread folder, or version of any project names its folder.
 * Every check that can't be made keeps every upload.
 */

/** What `upload` names a folder: 8 random bytes in hex. Anything else in `uploads/` isn't ours to remove. */
const ID = /^[0-9a-f]{16}$/;
export const UPLOAD_AGE = 86_400_000;
/** A file to read that's bigger than this isn't: it keeps every upload. */
const READ_MAX = 64 * 1024 * 1024;
/** The library and the renders: media, of which only links and text files are read. */
const MEDIA = new Set(["footage", "assets", "renders"]);
const HEX = /[0-9a-f]{16,}/gi;

/** The newest change to `path` or anything in it: a file still being written is new. */
function newest(path: string): number {
  const s = lstatSync(path);
  let at = Math.max(s.mtimeMs, s.ctimeMs);
  if (s.isDirectory())
    for (const name of readdirSync(path)) at = Math.max(at, newest(join(path, name)));
  return at;
}

/** Bytes under `path`, links not followed. */
function bytes(path: string): number {
  const s = lstatSync(path);
  if (!s.isDirectory()) return s.size;
  return readdirSync(path).reduce((n, name) => n + bytes(join(path, name)), 0);
}

/** Adds to `named` each of `ids` that `text` holds, wherever in a longer run of hex. */
function look(text: string, ids: Set<string>, named: Set<string>): void {
  for (const [run] of text.matchAll(HEX)) {
    const lower = run.toLowerCase();
    for (let i = 0; i + 16 <= lower.length; i++) {
      const id = lower.slice(i, i + 16);
      if (ids.has(id)) named.add(id);
    }
  }
}

/** Text that can name a file: read even in the library and the renders, where an agent may leave a page or a sidecar. */
const TEXT = /\.(svg|json|html?|css|m?js|txt|md|xml|fcpxml|edl|srt|vtt|ass)$/i;
/** Never read: git's objects are read through git, whole, and a page's packages name no upload. */
const SKIP = new Set([".git", "node_modules"]);

/**
 * Reads a project's or thread's folder for names: every link's target,
 * every text file (SVG included), and every other file that isn't video, sound, a
 * picture or a font. In `footage/`, `assets/` and `renders/` only links and text files are read.
 */
function walk(dir: string, see: (text: string) => void, top = true, media = false): void {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    const s = lstatSync(path);
    if (s.isSymbolicLink()) see(readlinkSync(path));
    else if (s.isDirectory()) walk(path, see, false, media || (top && MEDIA.has(name)));
    else if (s.isFile() && (TEXT.test(name) || (!media && !kindOf(name)))) {
      if (s.size > READ_MAX) throw new Error(`${path} is too big to read for uploads it names.`);
      see(readFileSync(path, "latin1"));
    }
  }
}

/** The folders in `dir`, not a file such as `.DS_Store`. */
const foldersIn = (dir: string): string[] =>
  readdirSync(dir)
    .map((name) => join(dir, name))
    .filter((path) => lstatSync(path).isDirectory());

/** Every thread folder under `<home>/threads`, the workspace's or not. */
const threadFolders = (home: string): string[] => {
  const root = threadsHome(home);
  return existsSync(root) ? foldersIn(root).flatMap(foldersIn) : [];
};

/** Which of `ids` something names. Throws when anything can't be read. */
async function named(home: string, ws: Workspace, ids: Set<string>): Promise<Set<string>> {
  const out = new Set<string>();
  const see = (text: string) => look(text, ids, out);
  // Every conversation once, whatever the number of uploads, with other requests let in (#892).
  for (const texts of ws.said()) {
    texts.forEach(see);
    await Bun.sleep(0);
  }
  // Archived projects too. One taken off the list had no folder left to read (#1362), and any
  // thread folder of its that's still here is read as every other is.
  const projects = ws.projects(true);
  const threads = ws.threads();
  const ownThreads = threadsHome(home);
  const folders = new Set([...projects.map((p) => p.dir), ...threadFolders(home)]);
  for (const t of threads) {
    const inside = relative(ownThreads, t.dir);
    // A thread folder that's gone from `threads/` holds nothing; one kept elsewhere must be read.
    if (existsSync(t.dir) || inside.startsWith("..") || isAbsolute(inside)) folders.add(t.dir);
  }
  for (const dir of folders) {
    if (!existsSync(dir))
      throw new Error(`${dir} can't be found: it may be on a drive that's out.`);
    await Bun.sleep(0); // a folder at a time, so a big home doesn't hold the server
    walk(dir, see);
  }
  for (const p of projects) {
    if (!existsSync(join(p.dir, ".git"))) continue;
    // A run of hex cut between two pieces is carried into the next.
    let carry = "";
    await eachObject(p.dir, (text) => {
      const all = carry + text;
      carry = /[0-9a-f]*$/i.exec(all)?.[0] ?? "";
      see(all.slice(0, all.length - carry.length));
    });
    see(carry);
  }
  return out;
}

export type Swept = { removed: string[]; bytes: number };

/** Removes the uploads nothing names that are over a day old. Never throws. */
export async function sweepUploads(home: string, ws: Workspace, now = Date.now()): Promise<Swept> {
  const done: Swept = { removed: [], bytes: 0 };
  const root = join(home, "uploads");
  const old = (id: string) => newest(join(root, id)) < now - UPLOAD_AGE;
  try {
    await Bun.sleep(0); // after the server's start, not during it
    if (!existsSync(root)) return done;
    const ids = new Set(
      readdirSync(root).filter(
        (id) => ID.test(id) && lstatSync(join(root, id)).isDirectory() && old(id),
      ),
    );
    if (!ids.size) return done;
    const used = await named(home, ws, ids);
    for (const id of ids) {
      if (used.has(id)) continue;
      await Bun.sleep(0); // the check below reads every conversation, so others get a turn first
      // Asked again just before: a message may have been sent while the folders were read.
      if (ws.mentions(id) || !old(id)) continue;
      const size = bytes(join(root, id));
      rmSync(join(root, id), { recursive: true, force: true });
      done.removed.push(id);
      done.bytes += size;
    }
  } catch (error) {
    // Unsure is kept: a check that failed never lets an upload go.
    console.error(`mockingbird: uploads kept: ${(error as Error).message}`);
  }
  return done;
}

/**
 * Removes the upload at `path`, a file `upload` saved, when its attachment is taken off a message
 * (#570), at any age, once nothing names its folder, by the same check as the sweep. Anything
 * else, or a check that can't be made, is kept. Whether it was removed.
 */
export async function discardUpload(home: string, ws: Workspace, path: unknown): Promise<boolean> {
  if (typeof path !== "string" || !isAbsolute(path)) return false;
  const root = join(home, "uploads");
  const [id, name, ...rest] = relative(root, resolve(path)).split(sep);
  if (!id || !ID.test(id) || !name || rest.length) return false;
  try {
    if ((await named(home, ws, new Set([id]))).has(id) || ws.mentions(id)) return false;
    rmSync(join(root, id), { recursive: true, force: true });
    return true;
  } catch (error) {
    console.error(`mockingbird: upload kept: ${(error as Error).message}`);
    return false;
  }
}
