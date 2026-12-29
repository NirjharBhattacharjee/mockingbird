import type { Change } from "@mockingbird/timeline/changes";
import { blobs, type RawFile, rawFile, run } from "./blobs.ts";
import { changes, checkId } from "./git.ts";
import { counted, fileChanges, isText, statusOf } from "./said.ts";

/** Each pair's changed files with their blobs before and after, from one `diff-tree`. */
export function filesOf(dir: string, pairs: [string, string][]): RawFile[][] {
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
  const all: RawFile[][] = [];
  const tokens = out.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const t = (tokens[i] ?? "").replace(/^\n/, "");
    if (t.startsWith(":")) {
      all.at(-1)?.push(rawFile(t, tokens[++i] ?? ""));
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

/** A version's whole id: `diff-tree --stdin` says back an abbreviated one unread. */
const FULL = /^[0-9a-f]{40}$/;

/** `changes` for one pair; undefined when it can't be read. */
function alone(dir: string, [from, to]: [string, string]): Change[] | undefined {
  try {
    return changes(dir, from, to);
  } catch {
    return;
  }
}

/** Each list of changed files, as `filesOf` gives them, in `fileChanges`' words: one git run for all their text. */
export function inWords(dir: string, all: RawFile[][]): Change[][] {
  const read = all.flat().filter((f) => isText(f.name));
  const text = blobs(dir, [...new Set(read.flatMap((f) => [f.was, f.now].filter(Boolean)))]);
  return all.map((files) =>
    counted(
      files.flatMap((f) =>
        fileChanges(statusOf(dir, f.status, f.name), f.name, text.get(f.was), text.get(f.now)),
      ),
    ),
  );
}

/** The changes of every pair in `pairs`, from two git runs. */
function together(dir: string, pairs: [string, string][]): (Change[] | undefined)[] {
  if (!pairs.length) return [];
  try {
    return inWords(dir, filesOf(dir, pairs));
  } catch (error) {
    console.error(`mockingbird: reading versions together: ${(error as Error).message}`);
    return pairs.map((pair) => alone(dir, pair));
  }
}

/**
 * `changes(dir, from, to)` for each pair, in two git runs however many there are (#584): the
 * version list asks for thirty at once, and one at a time that was about ninety runs. A pair
 * named by an abbreviated id is read on its own, and so is each pair when the two runs fail;
 * one that can't be read is undefined, never "no changes" (#1355).
 */
export function changesMany(
  dir: string,
  pairs: [from: string, to: string][],
): (Change[] | undefined)[] {
  const whole = pairs.map(([from, to]) => (from === "root" || FULL.test(from)) && FULL.test(to));
  const read = together(
    dir,
    pairs.filter((_, i) => whole[i]),
  );
  let next = 0;
  return pairs.map((pair, i) => (whole[i] ? read[next++] : alone(dir, pair)));
}
