import { basename, posix } from "node:path";

/** How the fields that differ between two things in a project are said (#370). */

export const val = (v: unknown) =>
  v === undefined || v === null ? "none" : typeof v === "object" ? "…" : String(v);

/** A source as the user knows it: its file's name, never the folders it's in (#559). */
const fileOf = (v: unknown) => (typeof v === "string" ? basename(v) : val(v));

/**
 * Whether two paths can be one file named two ways: a whole path and the same
 * file from the project file's folder, as `/threads/a/footage/talk.mp4` and
 * `../../footage/talk.mp4` are once `edit` has mended the first, or an
 * older project's path from its top folder and the mended one (`base` is
 * the project file's folder from there). Otherwise two paths from the
 * project file's folder are never one file: `footage/talk.mp4` isn't
 * `../footage/talk.mp4` or `backup/footage/talk.mp4`.
 */
function oneFile(a: unknown, b: unknown, base?: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [x, y] = [a, b].map((p) => p.replaceAll("\\", "/")) as [string, string];
  const whole = (p: string) => /^([a-z]:)?\//i.test(p);
  // An older project named footage from the thread's top folder: `footage/talk.mp4` there is
  // `../../footage/talk.mp4` from `videos/Film/`, as `edit` mends it (#568).
  // ponytail: read from the path alone. An old `footage/talk.mp4` that meant the thread's
  // `videos/Film/footage/talk.mp4`, swapped on purpose for the top folder's file, reads as no
  // change. Telling them apart needs the version's files, which this package doesn't read.
  const top = (p: string, q: string) =>
    !p.startsWith("../") && q.startsWith("../") && posix.join(base ?? "", q) === posix.normalize(p);
  if (!whole(x) && !whole(y)) return base !== undefined && (top(x, y) || top(y, x));
  if (whole(x) === whole(y)) return false;
  const [long, short] = whole(x) ? [x, y] : [y, x];
  // ponytail: by its ending, as nothing here can look at the disk. A whole path to another
  // folder's file of the same name and last folders reads as no change.
  return long.endsWith(`/${short.replace(/^(\.{1,2}\/)+/, "")}`);
}

/**
 * The fields of `a` and `b` that differ, as "zoom 1 → 1.3, moves changed". A
 * source is said by its file's name, and one file named by another path
 * isn't said at all.
 */
export function fields(a: object, b: object, skip: string[] = ["id"], base?: string): string {
  const A = a as Record<string, unknown>;
  const B = b as Record<string, unknown>;
  return [...new Set([...Object.keys(A), ...Object.keys(B)])]
    .filter((k) => !skip.includes(k) && JSON.stringify(A[k]) !== JSON.stringify(B[k]))
    .filter((k) => k !== "path" || !oneFile(A[k], B[k], base))
    .map((k) =>
      k === "path"
        ? fileOf(A[k]) === fileOf(B[k])
          ? `file changed (${fileOf(B[k])})`
          : `file ${fileOf(A[k])} → ${fileOf(B[k])}`
        : typeof (A[k] ?? B[k]) === "object"
          ? `${k} changed`
          : `${k} ${val(A[k])} → ${val(B[k])}`,
    )
    .join(", ");
}
