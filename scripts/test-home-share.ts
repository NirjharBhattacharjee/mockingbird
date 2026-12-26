// What an integration run shares from the real ~/.mockingbird (#844): the
// models, the pinned Chrome and the fonts, which cost a download to get back.
// Everything else (data.db, cache, logs, recordings, workspace.db) isn't
// shared, so it's made fresh in the throwaway home.
//
// Each shared folder is mirrored as real folders holding one link per finished
// file, not linked whole. Fonts are copied instead: a motion page may read only
// what really is in the home, so Chrome refuses a linked font (#1038). A file a test adds or renames over lands in the
// throwaway. The engine does write into a file in place, but only into a
// half-finished one: a download resumes by appending to `<model>.<sha>.part`
// (install/download.ts). So files still on their way in (`.part`, `.tmp`) are
// not shared, and a resumed download starts afresh in the throwaway.
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
} from "node:fs";
import { join } from "node:path";

export const SHARED = ["models", "bin", "fonts"];

/** A symlink, or a hard link where Windows won't make one without a privilege. */
function linkFile(target: string, link: string) {
  try {
    symlinkSync(target, link);
  } catch {
    try {
      linkSync(target, link);
    } catch {
      // Not shared: a test that needs the file skips or fails as it would without one.
    }
  }
}

/** Half-written: `m.bin.<sha>.part`, `x.tmp`, `<key>.<pid>.part.jpg`, a folder `chrome.part`. */
const unfinished = (name: string) => /\.(part|tmp)(\.|$)/.test(name);

/**
 * A clone where the disk can, so it takes no space or time; a plain copy elsewhere. A clone keeps
 * the original's dates, and every night at 03:35 macOS deletes what nobody has used for three days
 * from the temp folder, so a run going on then lost its fonts (#1157). It's dated now instead.
 */
function copy(from: string, to: string) {
  copyFileSync(from, to, constants.COPYFILE_FICLONE);
  const now = new Date();
  utimesSync(to, now, now);
}

/** `seen` holds the folders being walked, so a link back up the tree can't loop. */
function mirror(from: string, to: string, put = linkFile, seen = new Set<string>()) {
  const here = realpathSync(from);
  if (seen.has(here)) return;
  seen.add(here);
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || unfinished(entry.name)) continue;
    // A link inside the real home (a model kept on another drive, a versioned
    // .dylib) is followed once, here: the throwaway links the real file itself.
    let source = join(from, entry.name);
    if (entry.isSymbolicLink()) {
      try {
        source = realpathSync(source);
      } catch {
        continue; // dangling
      }
    }
    const kind = statSync(source);
    if (kind.isDirectory()) mirror(source, join(to, entry.name), put, seen);
    else if (kind.isFile()) put(source, join(to, entry.name));
  }
  seen.delete(here);
}

/** Mirrors the shared folders of `real` that exist into `home`. */
export function shareInto(real: string, home: string, dirs = SHARED) {
  for (const dir of dirs) {
    if (!existsSync(join(real, dir))) continue;
    mirror(join(real, dir), join(home, dir), dir === "fonts" ? copy : linkFile);
  }
}

/** Removes every link under `dir` and never descends into one. */
function unlinkLinks(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    // isSymbolicLink is true for a Windows junction too.
    if (entry.isSymbolicLink()) unlinkSync(path);
    else if (entry.isDirectory()) unlinkLinks(path);
  }
}

/** Makes every folder under `dir` readable and writable again, never following a link. */
function unlock(dir: string) {
  chmodSync(dir, 0o700);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) unlock(join(dir, entry.name));
  }
}

function clear(home: string) {
  unlinkLinks(home);
  rmSync(home, { recursive: true, force: true });
}

/** Removes a throwaway home: the links first, so what they point at is out of reach of the delete. */
export function removeHome(home: string) {
  if (!existsSync(home)) return;
  try {
    clear(home);
  } catch {
    // A test left a read-only or unreadable folder (EACCES): open it up and retry once.
    unlock(home);
    clear(home);
  }
}
