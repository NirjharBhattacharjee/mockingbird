import {
  chmodSync,
  constants,
  copyFileSync,
  linkSync,
  lstatSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";

/**
 * Links `to` to `from`: a junction or a symlink. Where neither is allowed it's a hard link, or a
 * read-only copy of a read-only file, since a hard link shares that flag with it (#989).
 */
export function link(from: string, to: string): void {
  rmSync(to, { force: true }); // a link left pointing at where the project used to be
  try {
    // A junction needs no rights on Windows, where a symlink does.
    symlinkSync(from, to, statSync(from).isDirectory() ? "junction" : "file");
  } catch {
    try {
      // Windows without the right to symlink a file.
      if (statSync(from).mode & 0o200) linkSync(from, to);
      else {
        copyFileSync(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        chmodSync(to, 0o444);
      }
    } catch {
      // The thread still opens; a clip that needs this file says it's missing.
    }
  }
}

/**
 * Takes away every link `linkLibrary` put in a thread, at the top or deeper,
 * without following one. Git for Windows can read a junction as a plain
 * folder and walk into it, so they go before git removes the rest. A read-only
 * copy `link` made is made writable, or Windows won't remove it (#989).
 */
export function unlinkLibrary(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const what = lstatSync(path);
    if (!what.isSymbolicLink()) {
      if (what.isDirectory()) unlinkLibrary(path);
      // Not a hard link: its flag is the project's file's too.
      else if (!(what.mode & 0o200) && what.nlink === 1) chmodSync(path, 0o644);
      continue;
    }
    try {
      unlinkSync(path);
    } catch {
      rmdirSync(path); // a junction to a folder, where unlink isn't enough
    }
  }
}
