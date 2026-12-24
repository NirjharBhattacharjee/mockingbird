import { existsSync } from "node:fs";
import type { WorkspaceThread } from "@mockingbird/store";
import { stays } from "@mockingbird/versions";
import type { Stays } from "@mockingbird/wire";
import { reading } from "./history.ts";
import type { Context } from "./runs.ts";

/** How many files a dialog names; the rest are a number (#1070). */
const NAMED = 5;

/** The files of `t` that keeping it, or with `for=delete` deleting it, wouldn't bring to the project. */
export function staying(ctx: Context, t: WorkspaceThread, url: URL): Stays {
  // Its folder gone, it has nothing left to lose.
  const project = ctx.ws.project(t.projectId)?.dir;
  if (!project || !existsSync(t.dir)) return { files: [] };
  const all = reading(t.dir, () => stays(t.dir, project, url.searchParams.get("for") !== "delete"));
  const more = all.length - NAMED;
  return { files: all.slice(0, NAMED), ...(more > 0 && { more }) };
}
