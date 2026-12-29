import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  rmSync,
  type Stats,
  statSync,
  symlinkSync,
} from "node:fs";
import { chmod, copyFile, link, lstat, rename, rm, utimes } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { relinkThreads } from "@mockingbird/versions";
import { kindOf, type LibraryKind } from "@mockingbird/wire";
import { notDrawn } from "../inspect/photo.ts";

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

/**
 * Each file's hash, by its path, inode, times and size: a file brought in again isn't read
 * whole again. The change time is in it, so bytes put back with an old time (`cp -p`) are read.
 */
const hashes = new Map<string, Promise<string>>();

/**
 * `file`'s key in `hashes`, or undefined when its disk can't tell one version of it from
 * another: one that says 0 for the inode or the change time (#619).
 */
function keyOf(file: string): string | undefined {
  const s = statSync(file, { bigint: true });
  if (!s.ino || !s.ctimeNs) return;
  return [realpathSync(file), s.ino, s.ctimeNs, s.mtimeNs, s.size].join("\0");
}

/**
 * The SHA-1 of the whole file, read a piece at a time so the server isn't held. A hash is
 * kept only if the file's key is the same once it's read: on a disk whose inode or change
 * time moves by itself, every hash is read again.
 */
function hashOf(file: string): Promise<string> {
  const key = keyOf(file);
  let h = key ? hashes.get(key) : undefined;
  if (!h) {
    h = (async () => {
      const sha = createHash("sha1");
      for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 }))
        sha.update(chunk);
      return sha.digest("hex");
    })();
    if (key) {
      // ponytail: never trimmed; a key and a hash per file brought in while the server runs.
      hashes.set(key, h);
      const drop = () => hashes.delete(key);
      h.then(() => {
        try {
          if (keyOf(file) !== key) drop();
        } catch {
          drop(); // gone since
        }
      }, drop);
    }
  }
  return h;
}

/**
 * Whether two files hold the same thing: one file, or the same size, first megabyte and
 * whole-file hash (#570). The first megabyte turns most different files away unread.
 */
async function same(a: string, b: string): Promise<boolean> {
  if (realpathSync(a) === realpathSync(b)) return true;
  if (statSync(a).size !== statSync(b).size) return false;
  const head = (file: string) => {
    const fd = openSync(file, "r");
    try {
      const buf = Buffer.alloc(1 << 20);
      return buf.subarray(0, readSync(fd, buf, 0, buf.length, 0));
    } finally {
      closeSync(fd);
    }
  };
  if (!head(a).equals(head(b))) return false;
  return (await hashOf(a)) === (await hashOf(b));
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
 * copy says it was changed, `mode` what it may be used for. With `cloneOnly`
 * it fails rather than copy, on a disk that can't clone.
 */
export async function copyNew(
  from: string,
  to: string,
  o: { mode?: number; at?: Date; cloneOnly?: boolean } = {},
) {
  // Bun's copyFile on Windows ignores COPYFILE_FICLONE_FORCE and makes a whole copy (#599).
  // ponytail: also rules out real block cloning on ReFS/Dev Drive; drop the check if Bun ever clones there.
  if (o.cloneOnly && process.platform === "win32") {
    throw Object.assign(new Error("can't clone on Windows"), { code: "ENOTSUP" });
  }
  const part = join(dirname(to), `.${Date.now()}-${randomUUID()}.part`);
  const flags =
    constants.COPYFILE_EXCL |
    (o.cloneOnly ? constants.COPYFILE_FICLONE_FORCE : constants.COPYFILE_FICLONE);
  await copyFile(from, part, flags).catch(async (error: NodeJS.ErrnoException) => {
    // What's there already isn't this call's to remove; half a copy is.
    if (error.code !== "EEXIST") await rm(part, { force: true });
    throw error;
  });
  // The name is only hidden clutter once `to` is taken, and `sweep` takes it later.
  const drop = () => rm(part, { force: true }).catch(() => {});
  try {
    // Windows copies the read-only flag with the file, and won't remove a read-only name (#477).
    await chmod(part, 0o644);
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
    await drop(); // first: `mode` may make the file read-only again, under both names
    if (o.mode !== undefined) await chmod(to, o.mode);
  } finally {
    await drop();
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
 * leaves the file where it is. An import is a read-only copy and never a hard
 * link, which would make the user's own file read-only.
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
  const drawing = notDrawn(basename(from));
  if (drawing) throw new Error(drawing);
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
    // The file there is read a while: another page may remove or replace it meanwhile.
    const was = lstatSync(to, { bigint: true, throwIfNoEntry: false });
    const match = await same(from, to).catch(() => false);
    const now = lstatSync(to, { bigint: true, throwIfNoEntry: false });
    if (!now) continue; // gone: the name is free again
    // The size too: on a drive that gives every file the id 0, the id says nothing.
    if (match && now.ino === was?.ino && now.mtimeNs === was.mtimeNs && now.size === was.size) {
      return { kind, path: relative(dir, to) };
    }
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

/**
 * The file `path` is, or links to. None for a folder, or for one that's gone or can't be read:
 * a list leaves it out, instead of failing for all the others.
 */
export function fileAt(path: string): Stats | undefined {
  try {
    const at = statSync(path);
    if (at.isFile()) return at;
  } catch {}
}

/** What's in the project's library, footage first, each kind by name. */
export function library(dir: string): Item[] {
  const out: Item[] = [];
  for (const kind of KINDS) {
    const folder = join(dir, folderOf(kind));
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder).sort()) {
      if (name.startsWith(".")) continue;
      const file = join(folder, name);
      const at = fileAt(file);
      if (at) out.push({ kind, name, path: relative(dir, file), bytes: at.size });
    }
  }
  return out;
}
