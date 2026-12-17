/**
 * The user's LUT library (docs/COLOUR_PLAN.md, foundation): `.cube` files in
 * `<home>/luts`, each named by `LUT_NAME`, that a grade's `lut` names. A
 * reference match saves its LUT here as `match-<hash>` (the workspace's once the
 * grade is kept); `color_lut` imports
 * into it and lists it (F5).
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LUT_NAME } from "@mockingbird/grade";
import { userLuts } from "../guide.ts";

/** The path of library LUT `name`; an error for a name that isn't one. */
export function lutPath(name: string, dir = userLuts()): string {
  if (!LUT_NAME.test(name))
    throw new Error(`"${name}" isn't a LUT name: lower case letters, digits and dashes.`);
  return join(dir, `${name}.cube`);
}

/** `match-` and the first 12 hex digits of the sha256 of `cube`: a match's LUT name. */
export const matchName = (cube: string) =>
  `match-${createHash("sha256").update(cube).digest("hex").slice(0, 12)}`;

/** Saves `cube` (a `.cube`'s text) as library LUT `name`, replacing one of that name; its path. */
export function saveLut(name: string, cube: string, dir = userLuts()): string {
  const file = lutPath(name, dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Before the write: a folder another user made is refused unwritten.
  if (dir === pendingLuts()) prunePending(dir);
  const part = `${file}.${process.pid}-${Date.now()}.part`;
  writeFileSync(part, cube);
  renameSync(part, file);
  return file;
}

/** The library's LUT names, sorted. */
export function listLuts(dir = userLuts()): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".cube") && LUT_NAME.test(f.slice(0, -5)))
    .map((f) => f.slice(0, -5))
    .sort();
}

/**
 * Where the workspace's match keeps its LUT until the user keeps the grade
 * (#574): the temp folder, as baked grades are, so a match that's thrown
 * away, or re-run as the strength slider moves, never reaches the library.
 * One folder a user: Linux's /tmp is shared.
 */
export const pendingLuts = () =>
  join(tmpdir(), `mockingbird-match-luts-${process.getuid?.() ?? "user"}`);

/** How many pending match LUTs are kept, and for how long. */
export const PENDING_MAX = 20;
export const PENDING_MS = 24 * 60 * 60 * 1000;

/**
 * Drops pending match LUTs older than a day, and all but the newest
 * `PENDING_MAX`. Refuses a folder another user made, as someone could on a
 * shared /tmp to swap the LUTs.
 */
export function prunePending(dir = pendingLuts(), now = Date.now()): void {
  if (!existsSync(dir)) return;
  if (process.getuid && statSync(dir).uid !== process.getuid())
    throw new Error(`${dir} belongs to another user, so a match can't wait there.`);
  const age = (f: string) => {
    try {
      return now - statSync(join(dir, f)).mtimeMs;
    } catch {
      return Number.POSITIVE_INFINITY; // gone already
    }
  };
  readdirSync(dir)
    .map((f) => [f, age(f)] as const)
    .sort((a, b) => a[1] - b[1])
    .forEach(([f, t], i) => {
      if (i >= PENDING_MAX || t > PENDING_MS) rmSync(join(dir, f), { force: true });
    });
}

/** The folder that holds library LUT `name`: the library, or the pending matches when only they have it. */
export function lutsWith(name: string, dir = userLuts()): string {
  if (!name || existsSync(lutPath(name, dir))) return dir;
  return existsSync(lutPath(name, pendingLuts())) ? pendingLuts() : dir;
}

/** Whether library LUT `name` is in neither the library nor the pending matches. */
export const lutGone = (name: string, dir = userLuts()) =>
  !existsSync(lutPath(name, lutsWith(name, dir)));

/**
 * Copies pending match LUT `name` into the library, unless the library has
 * it; an error when neither has it, as when the OS cleared the temp folder
 * between the match and the keep.
 */
export function keepLut(name: string, dir = userLuts()): void {
  if (lutGone(name, dir)) throw new Error(`LUT "${name}" is gone: match again.`);
  if (lutsWith(name, dir) === dir) return;
  saveLut(name, readFileSync(lutPath(name, pendingLuts()), "utf8"), dir);
}
