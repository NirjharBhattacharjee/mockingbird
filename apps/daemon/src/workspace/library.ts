import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { relinkThreads } from "@mockingbird/versions";

/**
 * A project's library (#372): its footage, and its assets (fonts, pictures,
 * music). Every thread reads the same files, so an imported file is never
 * written over and is read-only.
 */

export type Kind = "footage" | "music" | "pictures" | "fonts";

const TYPES: Record<Kind, string[]> = {
  footage: ["mp4", "mov", "m4v", "mkv", "webm", "avi", "mts"],
  music: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "aiff"],
  pictures: ["png", "jpg", "jpeg", "webp", "gif", "svg", "heic", "tiff"],
  fonts: ["ttf", "otf", "woff", "woff2"],
};
export const KINDS = Object.keys(TYPES) as Kind[];

/** What a file is, by its extension. A sound is music unless the import says it's footage (a voiceover). */
export function kindOf(file: string): Kind | undefined {
  const ext = extname(file).slice(1).toLowerCase();
  return KINDS.find((k) => TYPES[k].includes(ext));
}

const folderOf = (kind: Kind) => (kind === "footage" ? "footage" : join("assets", kind));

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
export function importFile(
  dir: string,
  source: string,
  o: { as?: Kind; link?: boolean } = {},
): Imported {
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
  const name = basename(from, ext);
  let to = join(folder, name + ext);
  // Not existsSync: a link whose file is gone still holds the name, and a copy would follow it out of the project.
  for (let n = 2; lstatSync(to, { throwIfNoEntry: false }); n++) {
    if (existsSync(to) && same(from, to)) return { kind, path: relative(dir, to) };
    to = join(folder, `${name}-${n}${ext}`);
  }
  if (o.link) symlinkSync(from, to);
  else {
    // Exclusive: never through a link, never over a file that appeared meanwhile.
    copyFileSync(from, to, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    chmodSync(to, 0o444); // every thread reads this file; none may change it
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
