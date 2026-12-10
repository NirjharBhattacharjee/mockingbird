import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { chmod, copyFile, link, lstat, rename, rm, utimes } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { relinkThreads } from "@mockingbird/versions";
import { kindOf, type LibraryKind } from "@mockingbird/wire";
import { videos } from "./projects.ts";

/**
 * A project's library (#372): its footage, and its assets (fonts, pictures,
 * music). Every thread reads the same files, so an imported file is never
 * written over and is read-only.
 */

export type Kind = LibraryKind;

/** The kinds in the order the library lists them. */
export const KINDS: Kind[] = ["footage", "music", "pictures", "fonts"];
export { kindOf };

export const folderOf = (kind: Kind) => (kind === "footage" ? "footage" : join("assets", kind));

/** Whether two files hold the same thing: one file, or the same size and the same first megabyte. */
function same(a: string, b: string): boolean {
  if (realpathSync(a) === realpathSync(b)) return true;
  if (statSync(a).size !== statSync(b).size) return false;
  // ponytail: the first megabyte, not a hash of a 4 GB file. Two takes that differ only later get a second copy.
  const head = (file: string) => {
    const fd = openSync(file, "r");
    try {
      const buf = Buffer.alloc(1 << 20);
      return buf.subarray(0, readSync(fd, buf, 0, buf.length, 0));
    } finally {
      closeSync(fd);
    }
  };
  return head(a).equals(head(b));
}

/** What `link` fails with on a disk with no hard links (FAT, exFAT), or Windows without the right to make one. */
export const NO_HARD_LINKS = ["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS"];

/** `copyNew`'s hidden names, with when each was begun: a copy's own times can be its source's. */
const PART = /^\.(\d+)-[0-9a-f-]{36}\.part$/;

/**
 * Removes what a copy cut short by a crash left in the project at `dir`
 * (#458): only `copyNew`'s names, begun over an hour ago.
 */
export function sweep(dir: string): void {
  for (const folder of [...KINDS.map(folderOf), "renders"]) {
    try {
      for (const name of readdirSync(join(dir, folder))) {
        const begun = Number(PART.exec(name)?.[1]);
        if (begun < Date.now() - 3_600_000) rmSync(join(dir, folder, name), { force: true });
      }
    } catch {
      // A folder that isn't there, or a file that won't go, is no reason not to start.
    }
  }
}

/**
 * Copies `from` to `to`, a name nothing holds yet, without holding the
 * server: a clone where the disk can make one, else a copy off the server's
 * thread. It's written under a hidden name and given `to` only once whole,
 * so a half-copied file is never listed. Never through a link, never over a
 * file that appeared meanwhile: that throws `EEXIST`. `at` is when the
 * copy says it was changed, `mode` what it may be used for.
 */
export async function copyNew(from: string, to: string, o: { mode?: number; at?: Date } = {}) {
  const part = join(dirname(to), `.${Date.now()}-${randomUUID()}.part`);
  const flags = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE;
  await copyFile(from, part, flags).catch(async (error: NodeJS.ErrnoException) => {
    // What's there already isn't this call's to remove; half a copy is.
    if (error.code !== "EEXIST") await rm(part, { force: true });
    throw error;
  });
  try {
    if (o.at) await utimes(part, new Date(), o.at);
    try {
      await link(part, to); // exclusive, and a link at `to` isn't followed
    } catch (error) {
      if (!NO_HARD_LINKS.includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      // A disk without hard links (exFAT, FAT): rename, which would replace, so look first.
      // ponytail: a file that appears between the look and the rename is replaced.
      if (await lstat(to).catch(() => undefined)) {
        throw Object.assign(new Error(`${to} exists`), { code: "EEXIST" });
      }
      await rename(part, to);
    }
    await rm(part, { force: true }); // first: Windows won't remove a read-only file
    if (o.mode !== undefined) await chmod(to, o.mode);
  } finally {
    await rm(part, { force: true });
  }
}

export type Imported = { kind: Kind; path: string };

/**
 * Brings `source` into the project at `dir`: footage to `footage/`, the rest
 * to `assets/<kind>/`. Returns its path from the project folder; a clip in
 * `videos/<name>/project.json` reaches it as `../../<path>`, from a thread
 * too. A file that's already there is left, and
 * a different file with the same name gets a number. The copy is a clone
 * where the disk can make one (APFS), so it takes no extra space; `link`
 * leaves the file where it is.
 */
export async function importFile(
  dir: string,
  source: string,
  o: { as?: Kind; link?: boolean } = {},
): Promise<Imported> {
  const from = resolve(source);
  if (!existsSync(from) || !statSync(from).isFile()) throw new Error(`${source} isn't a file.`);
  const kind = o.as ?? kindOf(from);
  if (!kind) {
    throw new Error(
      `mockingbird can't tell what ${basename(from)} is. It imports video, sound, pictures and fonts.`,
    );
  }
  const folder = join(dir, folderOf(kind));
  const fresh = !existsSync(join(dir, kind === "footage" ? "footage" : "assets"));
  mkdirSync(folder, { recursive: true });
  const ext = extname(from);
  // A name starting with a dot is hidden, and the library lists no hidden file (#409).
  const name = basename(from, ext).replace(/^\.+/, "") || "file";
  let to = join(folder, name + ext);
  for (let n = 2; ; n++) {
    // Not existsSync: a link whose file is gone still holds the name, and a copy would follow it out of the project.
    if (!lstatSync(to, { throwIfNoEntry: false })) {
      if (o.link) {
        symlinkSync(from, to);
        break;
      }
      try {
        await copyNew(from, to, { mode: 0o444 }); // every thread reads this file; none may change it
        break;
      } catch (error) {
        // Another import took the name while this one copied: it may be this file.
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    if (existsSync(to) && same(from, to)) return { kind, path: relative(dir, to) };
    to = join(folder, `${name}-${n}${ext}`);
  }
  // A thread links `footage/` and `assets/` when it starts, so one made just now isn't in any yet.
  // The file is in either way: a link that can't be made now is made by the next `linkThreads`.
  if (fresh) linkThreads(dir);
  return { kind, path: relative(dir, to) };
}

/** Links the project's library folders into its threads. One that can't be linked doesn't stop the caller. */
export function linkThreads(dir: string): void {
  try {
    relinkThreads(dir);
  } catch (error) {
    console.error(`mockingbird: ${(error as Error).message}`);
  }
}

export type Item = Imported & { name: string; bytes: number };

/** What's in the project's library, footage first, each kind by name. */
export function library(dir: string): Item[] {
  const out: Item[] = [];
  for (const kind of KINDS) {
    const folder = join(dir, folderOf(kind));
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder).sort()) {
      const file = join(folder, name);
      // A link whose file was moved away is skipped, not an error.
      if (name.startsWith(".") || !existsSync(file) || !statSync(file).isFile()) continue;
      out.push({ kind, name, path: relative(dir, file), bytes: statSync(file).size });
    }
  }
  return out;
}

/**
 * The videos, in the project at `dir` or in any of `threads`' folders, whose
 * project file names the library file at `path` (from the project folder).
 * A name is matched by the file it reaches, not its spelling, so
 * `../../FOOTAGE/Take.MOV` on a disk that ignores case is a use. A project
 * file that can't be read counts as a use: what it names can't be known.
 * Each name once, in order.
 */
export function usersOf(dir: string, threads: string[], path: string): string[] {
  // lstat, not stat: a link in the library is its own entry, and a clip naming the file it points at doesn't use it.
  const want = lstatSync(join(dir, path), { bigint: true });
  const base = basename(path).toLowerCase();
  const reaches = (p: string) => {
    try {
      const s = lstatSync(p, { bigint: true, throwIfNoEntry: false });
      return s?.ino === want.ino && s.dev === want.dev;
    } catch {
      return false; // a string that isn't a path the disk can look up
    }
  };
  const out = new Set<string>();
  for (const d of [dir, ...threads]) {
    if (!existsSync(d)) continue;
    for (const v of videos(d)) {
      const from = dirname(v.file);
      // Every string in the file, so a clip, a sound under it and an overlay's picture all count.
      const names = (x: unknown): boolean =>
        typeof x === "string"
          ? basename(x).toLowerCase() === base && reaches(resolve(from, x))
          : typeof x === "object" && x !== null && Object.values(x).some(names);
      try {
        if (names(JSON.parse(readFileSync(v.file, "utf8")))) out.add(v.name);
      } catch {
        out.add(v.name); // changed while being read
      }
    }
  }
  return [...out].sort();
}
