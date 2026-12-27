import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Change } from "@mockingbird/timeline/changes";
import { same } from "./bytes.ts";
import { again, anothers, clipsIn, remade } from "./clips.ts";
import { type Unsaved, unsavedFiles } from "./git.ts";
import { hidden, isEdit, on, videoOf } from "./holds.ts";
import { keptIn } from "./kept.ts";
import { played } from "./made.ts";
import { filesOf, inWords } from "./many.ts";
import { nameIn } from "./plays.ts";
import { askOnce } from "./steps.ts";
import { threadDir } from "./threads.ts";
import { carries, changedIn, olderIn, touched } from "./touched.ts";

/** Which of a thread's changes a keep takes to the project (#1048). */
export type Take = {
  /** The videos it takes, each whole. */
  own: Set<string>;
  /** The changed files that are asked of: those videos', and `also` (`inTheWay`). */
  files: Map<string, string>;
  /** Files of other videos that those play, the thread changed and the project hasn't got: they come too. */
  also: Set<string>;
  /** Videos the thread kept before and hasn't changed since, or left out of this keep: the project's stay. */
  left: Set<string>;
  /** Videos the user left out of this keep or an earlier one (#1186): the project's versions haven't got them. */
  out: Set<string>;
  /** Clips made again since, by name, that the project has the one before of: no version says so. */
  again: string[];
  /** Those of `again` that take the place of one the project got since this thread started. */
  over: string[];
  /** Whether any clip no version holds was made since, new ones too. */
  made: boolean;
  /** Why it can't be kept, in a sentence for the user. */
  refused?: string;
};

/**
 * What keeping the thread at `dir` takes to the project at `main`, whose latest version is
 * `project` ("" when it has none): the videos the thread changed since its last keep, or since it
 * started when it has none noted. With nothing changed since, it's those the project had from it
 * then, so a thread can still be kept again after the project went back or another thread
 * replaced them. A clip no version holds, made again, is a change to each video that plays it.
 * `dirty` and `now` are as `changedIn` has them, and `wait` names pictures the
 * next save takes in. `leave` names videos the user doesn't want in the project (#1186).
 */
export function taking(
  dir: string,
  main: string,
  project: string,
  {
    dirty = false,
    now,
    wait = [],
    leave = new Set<string>(),
  }: { dirty?: boolean; now?: Unsaved[]; wait?: string[]; leave?: Set<string> } = {},
): Take {
  if (dirty) now ??= unsavedFiles(dir);
  const all = changedIn(dir, project, dirty, now);
  const every = new Set([...touched(main, all), ...wait.map(videoOf)]);
  const clips = clipsIn(dir);
  const kept = every.size || all.size || clips.length ? keptIn(dir) : undefined;
  const made = remade(dir, main, clips, kept);
  const newer = made.flatMap((clip) => [...clip.videos]);
  for (const video of newer) every.add(video);
  const names = again(main, made);
  const said = { again: names, over: anothers(dir, names, kept), made: made.length > 0 };
  if (!kept && !leave.size) {
    return { own: every, files: all, also: new Set(), left: new Set(), out: new Set(), ...said };
  }
  // A source the thread took away is no change to the project (#988).
  const matters = ([name, status]: [string, string]) =>
    !hidden(name) && (isEdit(name) || !status.includes("D"));
  let takes: Set<string> | undefined;
  if (kept) {
    const since = [...changedIn(dir, kept.id, dirty, now)].filter(matters).map(([name]) => name);
    const only = new Set([...[...since, ...wait].map(videoOf), ...newer]);
    // One left out stays on offer until it's taken (#1186).
    takes = new Set([...(only.size ? only : kept.videos), ...(kept.out ?? [])]);
  }
  const wanted = (video: string) => !leave.has(video) && (takes?.has(video) ?? true);
  const own = new Set([...every].filter(wanted));
  const files = new Map([...all].filter(([name]) => wanted(videoOf(name))));
  const left = new Set([...every].filter((video) => !own.has(video)));
  const out = new Set([...(kept?.out ?? []), ...leave]);
  const { also, refused } = shared(dir, main, own, all, wait);
  for (const name of also) files.set(name, all.get(name) ?? "A");
  return { own, files, left, out, also, ...said, ...(refused && { refused }) };
}

/**
 * Of the files the videos in `own` play, those the thread changed that are another video's: the
 * ones the project hasn't got, to bring, or why it can't be kept when the project has another by
 * that name, which its own video plays. A clip no version holds isn't one: `rename` and `carry`
 * see to it. What only a page the edit doesn't play loads is never a reason: it comes if it can.
 */
function shared(
  dir: string,
  main: string,
  own: Set<string>,
  all: Map<string, string>,
  wait: string[],
): Pick<Take, "also" | "refused"> {
  const changed = new Set([...all.keys(), ...wait].filter((name) => !own.has(videoOf(name))));
  const also = new Set<string>();
  if (!changed.size || !own.size) return { also };
  const loaded: { inside: string; drawn: boolean }[] = [];
  const list = played(dir, own, { loads: (inside, drawn) => loaded.push({ inside, drawn }) });
  for (const { inside, drawn } of [...list.filter((p) => !p.drawn), ...loaded]) {
    const name = nameIn(dir, inside);
    if (!changed.has(name) || hidden(name) || !on(join(dir, inside))?.isFile()) continue;
    const its = join(main, inside);
    if (!existsSync(its)) also.add(name);
    else if (!drawn && !same(join(dir, inside), its)) {
      return {
        also,
        refused: `This edit can't be kept: it plays "${name}", which belongs to another video, and the project has another one by that name. Ask the agent to give this edit a copy under another name, then keep it again.`,
      };
    }
  }
  return { also };
}

/**
 * What keeping the thread at `dir` would change in the project, from the project's latest
 * version `project` ("root" when it has none) to the thread's, `mine`, in `fileChanges`' words.
 * `main` is the project's folder.
 */
export function keepChanges(
  dir: string,
  project: string,
  mine: string,
  main = threadDir(dir, ""),
): Change[] {
  return askOnce(() => {
    const { own, also } = taking(dir, main, project === "root" ? "" : project);
    const older = olderIn(dir, project, mine);
    const takes = (name: string) => also.has(name) || (own.has(videoOf(name)) && !older.has(name));
    const files = (filesOf(dir, [[project, mine]])[0] ?? []).filter(
      (f) => takes(f.name) && carries(main, f.name, f.status),
    );
    return inWords(dir, [files])[0] ?? [];
  });
}
