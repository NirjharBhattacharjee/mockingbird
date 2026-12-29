import { existsSync } from "node:fs";
import { nothingSaved } from "./git.ts";
import { inGit } from "./in-git.ts";
import { type Cmd, complaints, type Run, runAsync, type Steps } from "./steps.ts";
import { unreadable } from "./told.ts";

function* one(cmd: Cmd): Steps<Run> {
  return yield cmd;
}

/** git in `dir` without blocking: a search over many versions can take seconds. */
const git = (dir: string, args: string[], stdin?: string) => runAsync(one({ dir, args, stdin }));

/** The newest `limit` versions' ids in `dir`: none in a folder that's gone, has no git or has nothing saved. */
async function idsIn(dir: string, limit: number): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const log = await git(dir, ["log", "-n", String(limit), "--format=%H"]);
  if (log.ok) return log.out.split("\n").filter(Boolean);
  if (!inGit(dir) || (await runAsync(nothingSaved(dir)))) return [];
  throw new Error(log.err);
}

/**
 * The JSON files the last `limit` versions of each folder in `dirs` (a
 * project and its threads) saved holding any of `texts`, whatever its case:
 * each one's path from the folder and what it held, a file saved the same
 * at the same path in several versions once. Threads share the project's
 * history, so each version is searched once, from the first folder that's there.
 *
 * Throws a `Told` when git can't say (#1355). Finding nothing then let a file go that an older
 * version needs, and git can be back tomorrow: installed, or the folder this account's again.
 * Only a remove or a rename asks, so the library still lists without git (#440).
 */
export async function savedHolding(dirs: string[], texts: string[], limit = 200): Promise<Held[]> {
  try {
    return await holding(dirs, texts, limit);
  } catch (error) {
    throw unreadable(dirs[0] ?? "", error);
  }
}

type Held = { file: string; text: string };

async function holding(dirs: string[], texts: string[], limit: number): Promise<Held[]> {
  const logs = await Promise.all(dirs.map((d) => idsIn(d, limit)));
  const ids = [...new Set(logs.flat())];
  const repo = dirs[logs.findIndex((l) => l.length > 0)];
  if (!repo) return [];
  const hits: string[] = [];
  // A hundred at a time keeps the command under Windows' length limit.
  for (let i = 0; i < ids.length; i += 100) {
    const some = ids.slice(i, i + 100);
    const e = texts.flatMap((t) => ["-e", t]);
    const r = await git(repo, ["grep", "-l", "-z", "-i", "-F", ...e, ...some, "--", "*.json"]);
    // It ends the same way for no match and for a file it couldn't read, which it names.
    if (!(r.ok || r.no) || complaints(r.err).length) throw new Error(r.err);
    // Each `<version>:<path>`, the path as it is: without -z git quotes one holding `"`.
    // ponytail: cat-file reads a line each, so a path holding a newline is left out. Its -z needs git 2.43.
    hits.push(...r.out.split("\0").filter((h) => h && !h.includes("\n")));
  }
  if (!hits.length) return [];
  const read = await git(repo, ["cat-file", "--batch"], `${hits.join("\n")}\n`);
  if (!read.ok) throw new Error(read.err);
  const out = read.bytes;
  const seen = new Set<string>();
  const found: Held[] = [];
  for (let at = 0, n = 0; n < hits.length; n++) {
    const end = out.indexOf(10, at);
    const [blob = "", , size] = out.subarray(at, end).toString().split(" ");
    // "missing", or cut short: nothing after it can be trusted to line up.
    if (end < 0 || size === undefined) throw new Error(`cat-file couldn't read ${hits[n]}`);
    at = end + 1 + Number(size) + 1;
    const hit = hits[n] ?? "";
    const file = hit.slice(hit.indexOf(":") + 1);
    // The same file at another path names other files: its paths are from where it is.
    if (seen.has(`${blob} ${file}`)) continue;
    seen.add(`${blob} ${file}`);
    found.push({ file, text: out.subarray(end + 1, end + 1 + Number(size)).toString() });
  }
  return found;
}
