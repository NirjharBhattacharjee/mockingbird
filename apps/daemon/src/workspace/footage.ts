import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, sep } from "node:path";
import type { Workspace, WorkspaceThread } from "@mockingbird/store";
import { goneSaid } from "@mockingbird/wire";
import { FOLDER_GONE } from "./projects.ts";
import { Refuse } from "./refuse.ts";
import { signedStill } from "./timeline-view.ts";

/** The files the still, wave, source and output routes may read for a thread, and what's said when one is gone. */

/** `file` from the thread's folder, refused when it could name anything outside it. */
export function within(dir: string, file: string | null): string {
  if (!file || isAbsolute(file) || file.split(/[\\/]/).includes("..")) {
    throw new Refuse(400, "That file isn't part of this thread's video.");
  }
  return join(dir, file);
}

/** Whether the folder of the thread's project is gone. */
export function away(ws: Workspace, t: WorkspaceThread): boolean {
  const project = ws.project(t.projectId);
  return !!project && !existsSync(project.dir);
}

/**
 * The real path of the still, wave and source routes' `file`: one in the thread's folder, or
 * outside it when one of its project files names it (#559) and the address is the
 * server's own, signed when the video was listed.
 */
export function footage(ws: Workspace, t: WorkspaceThread, url: URL): string {
  const file = url.searchParams.get("file");
  const named = !!file && signedStill(t.id, file, url.searchParams.get("k") ?? "");
  const path = named ? file : within(t.dir, file);
  try {
    // `footage/` is a link to the library: the file is wherever it leads, as long as
    // that's still the thread's folder or its project's.
    const real = realpathSync.native(path);
    const roots = [t.dir, ws.project(t.projectId)?.dir ?? t.dir];
    if (!named && !roots.some((r) => real.startsWith(realpathSync.native(r) + sep))) {
      throw new Error();
    }
    if (!statSync(real).isFile()) throw new Error();
    return real;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      throw new Refuse(400, "That file isn't part of this thread's video.");
    }
    // Its own status, so the page says it's gone and not that it has no picture (#909).
    throw new Refuse(410, away(ws, t) ? FOLDER_GONE : goneSaid([basename(path)]));
  }
}
