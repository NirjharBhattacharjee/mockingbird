import type { Change } from "@mockingbird/timeline/changes";
import { blobs, run } from "./blobs.ts";
import { changes, checkId, fileChanges } from "./git.ts";

type File = { status: string; name: string; was: string; now: string };

/** Each pair's changed files with their blobs before and after, from one `diff-tree`. */
function filesOf(dir: string, pairs: [string, string][]): File[][] {
  // "<to> <from>" diffs from `from`; a lone "<to>" with --root diffs a first version from nothing.
  const lines = pairs.map(([from, to]) =>
    from === "root" ? checkId(to) : `${checkId(to)} ${checkId(from)}`,
  );
  const out = run(
    dir,
    [
      "diff-tree",
      "--stdin",
      "-r",
      "-z",
      "--root",
      "--always",
      "--no-renames",
      "--no-abbrev",
      "--format=%H %P",
    ],
    `${lines.join("\n")}\n`,
  ).toString();
  // Each pair starts with "<id> <parents>" (--always: even with nothing changed), then a ":"
  // line and a path for each changed file, all ending in NUL. git puts a newline before a
  // pair's first ":" line.
  const all: File[][] = [];
  const tokens = out.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const t = (tokens[i] ?? "").replace(/^\n/, "");
    if (t.startsWith(":")) {
      const [, , was = "", now = "", status = ""] = t.slice(1).split(" ");
      all.at(-1)?.push({ status, name: tokens[++i] ?? "", was, now });
      continue;
    }
    if (!t) continue;
    const [id = "", ...parents] = t.trim().split(" ");
    const [from, to] = pairs[all.length] ?? [];
    // A lone id is diffed from its parent if it has one: only a first version is from nothing.
    if (!to || !id.startsWith(to) || (from === "root" && parents.length)) {
      throw new Error(`diff-tree said ${id} for ${to}`);
    }
    all.push([]);
  }
  if (all.length !== pairs.length) throw new Error("diff-tree left a version out");
  return all;
}

/** A blob id of all zeros: the file isn't there on that side. */
const NONE = /^0+$/;

/** A version's whole id: `diff-tree --stdin` says back an abbreviated one unread. */
const FULL = /^[0-9a-f]{40}$/;

/** `changes` for one pair, or none when it can't be read. */
function alone(dir: string, [from, to]: [string, string]): Change[] {
  try {
    return changes(dir, from, to);
  } catch {
    return [];
  }
}

/** The changes of every pair in `pairs`, from two git runs. */
function together(dir: string, pairs: [string, string][]): Change[][] {
  if (!pairs.length) return [];
  try {
    const all = filesOf(dir, pairs);
    const ids = new Set(all.flat().flatMap((f) => [f.was, f.now].filter((b) => !NONE.test(b))));
    const text = blobs(dir, [...ids]);
    const of = (b: string) => (NONE.test(b) ? undefined : text.get(b));
    return all.map((files) =>
      files.flatMap((f) => fileChanges(f.status, f.name, of(f.was), of(f.now))),
    );
  } catch (error) {
    console.error(`mockingbird: reading versions together: ${(error as Error).message}`);
    return pairs.map((pair) => alone(dir, pair));
  }
}

/**
 * `changes(dir, from, to)` for each pair, in two git runs however many there are (#584): the
 * version list asks for thirty at once, and one at a time that was about ninety runs. A pair
 * named by an abbreviated id is read on its own, and so is each pair when the two runs fail;
 * one that can't be read has no changes.
 */
export function changesMany(dir: string, pairs: [from: string, to: string][]): Change[][] {
  const whole = pairs.map(([from, to]) => (from === "root" || FULL.test(from)) && FULL.test(to));
  const read = together(
    dir,
    pairs.filter((_, i) => whole[i]),
  );
  let next = 0;
  return pairs.map((pair, i) => (whole[i] ? (read[next++] ?? []) : alone(dir, pair)));
}
