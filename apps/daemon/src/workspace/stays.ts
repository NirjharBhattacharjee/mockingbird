import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { keeping, leftOut, stays } from "@mockingbird/versions";
import type { Stays } from "@mockingbird/wire";
import { reading } from "./history.ts";
import { videos } from "./projects.ts";
import { kindOf, renders, same } from "./renders.ts";
import { type Context, Refuse } from "./runs.ts";

/** How many files a dialog names; the rest are a number (#1070). */
const NAMED = 5;

/**
 * Whether the thread at `dir` has an edit the project at `main` hasn't got: what the page asks
 * about before it settles one (#441). Undefined when that can't be told.
 */
function unkept(dir: string, main: string): boolean | undefined {
  try {
    const { canKeep, refused } = keeping(dir, undefined, { main }).keeping;
    return canKeep || refused !== undefined;
  } catch (error) {
    console.error(`mockingbird: whether an edit was kept: ${(error as Error).message}`);
    return undefined;
  }
}

/**
 * The finished videos in the thread at `dir` that the project at `main` hasn't got in its
 * `renders/`, by whatever name an agent gave them: only one `render` named itself is copied there
 * (#427). A preview and a look board can be made again. `unread` hears when there may be more.
 */
function finished(dir: string, main: string, unread: () => void): Stays["files"] {
  const mine = renders(dir, unread).filter(({ name }) => {
    const { draft, board } = kindOf(name);
    return !draft && !board;
  });
  const have =
    mine.length && existsSync(join(main, "renders")) ? renders(join(main, "renders")) : [];
  return mine
    .filter((o) => !have.some((h) => same(h, o)))
    .map(({ name, bytes }) => ({ name, bytes }));
}

/**
 * What of `t` keeping it wouldn't bring to the project, or what deleting it would lose. `safe`, for
 * a delete, is the one answer both "Delete all"'s question and the delete itself go by (#1362): said
 * only when all of it could be looked at and nothing was found.
 */
export function staying(ctx: Context, t: WorkspaceThread, what: "keep" | "delete"): Stays {
  const deleting = what === "delete";
  const project = ctx.ws.project(t.projectId)?.dir;
  // Its folder gone, it has no files left to lose, but the project can still have its versions.
  if (!project || !existsSync(t.dir)) {
    return { files: [], ...(deleting && { unsure: true as const }) };
  }
  const there = existsSync(project);
  // Without the project's folder there's nothing to compare its edit with.
  let unsure = deleting && !there;
  const { all, out, edit } = reading(t.dir, () => ({
    all: stays(t.dir, project, !deleting),
    out: deleting && there ? leftOut(t.dir) : [],
    edit: deleting && there ? unkept(t.dir, project) : false,
  }));
  if (deleting) {
    const more = finished(t.dir, project, () => {
      unsure = true;
    });
    all.push(...more.filter((v) => !all.some((f) => f.name === v.name)));
    all.sort((a, b) => b.bytes - a.bytes);
  }
  unsure ||= edit === undefined;
  const more = all.length - NAMED;
  const left = out.flatMap((folder) =>
    videos(t.dir)
      .filter((v) => relative(t.dir, v.file).split(sep).join("/").startsWith(`${folder}/`))
      .map((v) => v.name),
  );
  return {
    files: all.slice(0, NAMED),
    ...(more > 0 && { more }),
    ...(left.length && { left }),
    ...(edit && { unkept: true as const }),
    ...(unsure && { unsure: true as const }),
    ...(deleting && !all.length && !out.length && !edit && !unsure && { safe: true as const }),
  };
}

/** Refuses unless the thread `id` is still settled and has nothing to lose, asked now. */
export function onlySafe(ctx: Context, id: string): void {
  const t = ctx.ws.thread(id);
  if (!t) return; // deleted meanwhile
  if (t.archivedAt === undefined) throw new Refuse(409, "It isn't settled any more.");
  if (!staying(ctx, t, "delete").safe) {
    throw new Refuse(409, "It may hold something that isn't in the project.");
  }
}
