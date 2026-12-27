import { existsSync } from "node:fs";
import { relative, sep } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { leftOut, stays } from "@mockingbird/versions";
import type { Stays } from "@mockingbird/wire";
import { reading } from "./history.ts";
import { videos } from "./projects.ts";
import type { Context } from "./runs.ts";

/** How many files a dialog names; the rest are a number (#1070). */
const NAMED = 5;

/** The files of `t` that keeping it, or with `for=delete` deleting it, wouldn't bring to the project. */
export function staying(ctx: Context, t: WorkspaceThread, url: URL): Stays {
  // Its folder gone, it has nothing left to lose.
  const project = ctx.ws.project(t.projectId)?.dir;
  if (!project || !existsSync(t.dir)) return { files: [] };
  const keeping = url.searchParams.get("for") !== "delete";
  const { all, out } = reading(t.dir, () => ({
    all: stays(t.dir, project, keeping),
    out: keeping ? [] : leftOut(t.dir),
  }));
  const more = all.length - NAMED;
  const left = out.flatMap((folder) =>
    videos(t.dir)
      .filter((v) => relative(t.dir, v.file).split(sep).join("/").startsWith(`${folder}/`))
      .map((v) => v.name),
  );
  return { files: all.slice(0, NAMED), ...(more > 0 && { more }), ...(left.length && { left }) };
}
