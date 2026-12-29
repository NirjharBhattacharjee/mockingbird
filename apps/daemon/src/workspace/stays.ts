import { existsSync, lstatSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { keeping, leftOut, others, stays } from "@mockingbird/versions";
import type { Stays } from "@mockingbird/wire";
import { reading } from "./history.ts";
import { videos } from "./projects.ts";
import { kindOf, renders, same } from "./renders.ts";
import { type Context, Refuse } from "./runs.ts";

/** How many files a dialog names; the rest are a number (#1070). */
const NAMED = 5;
/** What a preview is made of. A script or a voice with "-draft-2" in its name is somebody's work. */
const PREVIEW = /\.(mp4|mov|webm|srt)$/i;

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
 * What of `found` in the thread at `dir` is only there, the biggest first: not a video the project
 * at `main` has in its `renders/`, by whatever name (#427), nor a preview or a look board, which
 * can be made again.
 */
function onlyThere(dir: string, main: string, found: Stays["files"]): Stays["files"] {
  const out = join(main, "renders");
  const have = existsSync(out) ? renders(out) : [];
  const files = new Map<string, Stays["files"][number]>();
  for (const f of found) {
    const { draft, board } = kindOf(f.name);
    if ((draft && PREVIEW.test(f.name)) || board || files.has(f.name)) continue;
    const path = join(dir, f.name);
    const at = lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (!have.some((h) => same(h, { ...f, path, at }))) files.set(f.name, f);
  }
  return [...files.values()].sort((a, b) => b.bytes - a.bytes);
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
  const unread = () => {
    unsure = true;
  };
  const ask = () => ({
    all: [...stays(t.dir, project, !deleting), ...(deleting ? others(t.dir, project, unread) : [])],
    out: deleting && there ? leftOut(t.dir) : [],
    edit: deleting && there ? unkept(t.dir, project) : false,
  });
  let told: ReturnType<typeof ask> = { all: [], out: [], edit: undefined };
  try {
    told = reading(t.dir, ask);
  } catch (error) {
    if (!deleting) throw error;
    // Its versions can't be read, but its folder still can.
    console.error(`mockingbird: what a thread holds: ${(error as Error).message}`);
  }
  const { out, edit } = told;
  const made = deleting ? renders(t.dir, unread).map(({ name, bytes }) => ({ name, bytes })) : [];
  const all = deleting ? onlyThere(t.dir, project, [...told.all, ...made]) : told.all;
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
