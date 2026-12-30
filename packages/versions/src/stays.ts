import { existsSync } from "node:fs";
import { join } from "node:path";
import { same } from "./bytes.ts";
import { must, unsavedFiles } from "./git.ts";
import { hadIn, isCopy, treeOf } from "./had.ts";
import { allIn, hidden, isEdit, MOST, on, starts, tooBig, videoOf } from "./holds.ts";
import { leads, played } from "./made.ts";
import { linkTo } from "./own.ts";
import { nameIn, pictures, plays, slashed } from "./plays.ts";
import { askOnce } from "./steps.ts";
import { taking } from "./take.ts";
import { headOf } from "./threads.ts";

/**
 * A file that's in a thread and that keeping doesn't bring to the project, by name from the top.
 * `page` is the graphic that needs it to be drawn again, or what that loads.
 */
export type Stay = { name: string; bytes: number; page?: string };

/**
 * The files of the thread at `dir` that would be lost with it, the biggest first: sources too big
 * for a version (#1070), and what a page needs that keeping can't bring (#1095). Not one the
 * project at `main` has the same of, or that the thread has as it was given, though the project has
 * a newer one: its versions have it. For a keep, `keeping`, not a big one that comes along since the
 * edit plays it; a delete copies nothing, so it names that, a clip placed in the edit too.
 * Without the project's folder, only the big ones can be told.
 */
export const stays = (dir: string, main: string, keeping: boolean): Stay[] =>
  askOnce(() => staying(dir, main, keeping));

/**
 * Every file of the thread at `dir` that would go with it (#1362), whatever made it: a music bed,
 * captions, a picture no page shows. Not one the project at `main` has the same of, one it was
 * given, or one a version holds: `keeping` says whether the project has the edit. `unread` hears
 * of a folder that can't be read.
 */
export function others(dir: string, main: string, unread: () => void): Stay[] {
  const had = hadIn(dir);
  const there = existsSync(main);
  const held = new Set(there ? must(dir, ["ls-files", "-z"]).split("\0") : []);
  return allIn(dir, unread)
    .filter((name) => !held.has(name) && !isCopy(dir, had, name) && !alike(dir, main, name))
    .map((name) => ({ name, bytes: on(join(dir, name))?.size ?? 0 }));
}

/** Whether the thread at `dir` and the project at `main` have the same file at `inside`. */
function alike(dir: string, main: string, inside: string): boolean {
  try {
    return same(join(dir, inside), join(main, inside));
  } catch {
    return false; // one can't be read, so nobody can say they're alike
  }
}

function staying(dir: string, main: string, keeping: boolean): Stay[] {
  const had = hadIn(dir);
  const inProject = (inside: string) => alike(dir, main, inside);
  const bytes = (inside: string) => on(join(dir, inside))?.size ?? 0;
  const found = new Map<string, Stay>();
  const there = existsSync(main);
  const now = there ? unsavedFiles(dir) : undefined;
  const take = there ? taking(dir, main, headOf(main), { dirty: true, now }) : undefined;
  // What `carry` copies, by name: the project hasn't got it, and nothing's written through a link there.
  const comes = new Set(
    (take && keeping ? played(dir, take.own) : []).flatMap(({ inside }) =>
      existsSync(join(main, inside)) || linkTo(main, inside) || linkTo(dir, inside)
        ? []
        : [nameIn(dir, inside)],
    ),
  );
  if (take) {
    // What this keep takes, or an earlier one took: the project's versions have it.
    const inVersions = (video: string) =>
      (keeping || !take.out.has(video)) && (take.own.has(video) || take.left.has(video));
    const held = new Set([...must(dir, ["ls-files", "-z"]).split("\0"), ...pictures(dir)]);
    const tree = treeOf(dir, "HEAD");
    // A version of the project's holds it, whatever the project has by that name now.
    const given = (name: string) =>
      isCopy(dir, had, name) ||
      (!!had[name]?.id && had[name].id === tree.get(name) && !now?.some((u) => u.name === name));
    for (const { inside, what, by, page, whole, sure } of plays(dir, starts(dir), {
      every: true,
    })) {
      const name = nameIn(dir, inside);
      const clip = !keeping && what === "clip" && !isEdit(name) && !linkTo(dir, inside);
      if (clip && bytes(inside) > MOST && !isCopy(dir, had, name) && !inProject(inside)) {
        found.set(name, { name, bytes: bytes(inside) });
      }
      if (!page || !sure || given(name)) continue;
      // Of a video this keep leaves, nothing was going to come. A delete loses it all the same.
      if (keeping && take.left.has(videoOf(slashed(by)))) continue;
      const link = !!linkTo(dir, inside);
      if (link ? leads(join(dir, inside)) === leads(join(main, inside)) : !bytes(inside)) continue;
      const brought =
        comes.has(name) ||
        (held.has(name) && !linkTo(main, inside) && inVersions(videoOf(name))) ||
        (!link && inProject(inside));
      if (brought && !whole && !hidden(name)) continue;
      if (isEdit(name) && !whole && !hidden(name)) continue;
      found.set(name, { name, bytes: bytes(inside), page: slashed(by) });
    }
  }
  for (const name of tooBig(dir)) {
    if (found.has(name) || isCopy(dir, had, name) || (there && inProject(name))) continue;
    if (keeping && comes.has(name)) continue;
    found.set(name, { name, bytes: bytes(name) });
  }
  return [...found.values()].sort((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : 1));
}
