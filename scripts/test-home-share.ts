// What an integration run shares from the real ~/.mockingbird (#844): the
// models, the pinned Chrome and the fonts, which cost a download to get back.
// Everything else (data.db, cache, logs, recordings, workspace.db) isn't
// shared, so it's made fresh in the throwaway home.
//
// Each shared folder is mirrored as real folders holding one link per file, not
// linked whole. A file a test adds or renames over lands in the throwaway;
// only writing into an existing file in place would reach the real one, and
// nothing in the engine does that (downloads write a temp file and rename).
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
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

function mirror(from: string, to: string) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const source = join(from, entry.name);
    // Only real files and folders: a link inside the real home is left out, not followed.
    if (entry.isDirectory()) mirror(source, join(to, entry.name));
    else if (entry.isFile()) linkFile(source, join(to, entry.name));
  }
}

/** Mirrors the shared folders of `real` that exist into `home`. */
export function shareInto(real: string, home: string, dirs = SHARED) {
  for (const dir of dirs) if (existsSync(join(real, dir))) mirror(join(real, dir), join(home, dir));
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

/** Removes a throwaway home: the links first, so what they point at is out of reach of the delete. */
export function removeHome(home: string) {
  if (!existsSync(home)) return;
  unlinkLinks(home);
  rmSync(home, { recursive: true, force: true });
}
