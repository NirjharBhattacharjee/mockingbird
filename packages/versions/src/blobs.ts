/** Many files' text from one git run: what saving and reading many versions share (#584, #619). */

import { exec, runSync, type Steps } from "./steps.ts";
import { unreadable } from "./told.ts";

/** git in `dir` given `stdin`, its output as bytes. Throws a `Told` when git fails. */
export function run(dir: string, args: string[], stdin: string): Buffer {
  const r = exec({ dir, args, stdin });
  if (!r.ok) throw unreadable(dir, r.err);
  return r.bytes;
}

/** The text of each blob in `ids`, from one `cat-file --batch`, read by its size as `savedHolding` does. */
export const blobs = (dir: string, ids: string[]) => runSync(blobSteps(dir, ids));

export function* blobSteps(dir: string, ids: string[]): Steps<Map<string, string>> {
  const text = new Map<string, string>();
  if (!ids.length) return text;
  const r = yield { dir, args: ["cat-file", "--batch"], stdin: `${ids.join("\n")}\n` };
  if (!r.ok) throw unreadable(dir, r.err);
  const out = r.bytes;
  let at = 0;
  for (const id of ids) {
    const end = out.indexOf(10, at);
    const [sha, type, size] = out
      .subarray(at, end < 0 ? at : end)
      .toString()
      .split(" ");
    if (end < 0 || sha !== id || type !== "blob" || size === undefined) {
      throw new Error(`cat-file couldn't read ${id}`);
    }
    text.set(id, out.subarray(end + 1, end + 1 + Number(size)).toString());
    at = end + 1 + Number(size) + 1;
  }
  return text;
}

/** A changed file from a `--raw` line: its blob before and after, "" for a side with no text. */
export type RawFile = { status: string; name: string; was: string; now: string };

/**
 * A `--raw` line (":<mode> <mode> <id> <id> <status>") and its path as a `RawFile`. A side that
 * isn't there (all zeros) or is a folder with its own git (mode 160000, a commit this project
 * hasn't got) has no text.
 */
export function rawFile(line: string, name: string): RawFile {
  const [oldMode = "", newMode = "", was = "", now = "", status = ""] = line.slice(1).split(" ");
  const text = (mode: string, id: string) => (mode === "160000" || /^0+$/.test(id) ? "" : id);
  return { status, name, was: text(oldMode, was), now: text(newMode, now) };
}
