import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { removeThread, removeThreadFolder } from "@mockingbird/versions";
import type { Drafts } from "./draft.ts";
import { threadsHome } from "./projects.ts";
import { copiesDone } from "./renders.ts";
import { type Context, Refuse, type Runs } from "./runs.ts";

/** Refuses while the agent works in the thread `id` or waits on a question there: one busy check for deleting and settling (#913). */
export function stopFirst(turns: Runs, id: string, before: string): void {
  if (turns.running(id) || turns.waiting(id)) {
    throw new Refuse(409, `Stop the agent before ${before}.`);
  }
}

const real = (path: string) => (existsSync(path) ? realpathSync.native(path) : path);

/**
 * Deleting a thread (#410). While one is being deleted nothing else may
 * start in it: a message sent meanwhile is refused (#443).
 */
export function deleter(ctx: Context & { home: string }, turns: Runs, drafts: Drafts) {
  const deleting = new Set<string>();
  const busy = (id: string) => stopFirst(turns, id, "deleting this thread");

  return {
    /** Refuses a change to a thread that's being deleted. */
    check(id: string): void {
      if (deleting.has(id)) throw new Refuse(409, "This thread is being deleted.");
    },

    async remove(t: WorkspaceThread): Promise<void> {
      busy(t.id);
      deleting.add(t.id);
      try {
        await drafts.stop(t.id);
        busy(t.id); // a message sent before the delete began may have started the agent
        // A finished video may still be being copied out of this folder, which Windows won't remove then.
        await copiesDone();
        // A hand edit that began before the delete may have started a draft meanwhile.
        await drafts.stop(t.id);
        const project = ctx.ws.project(t.projectId);
        // Real paths: macOS's temp folder is /var to one and /private/var to another.
        const own = relative(real(threadsHome(ctx.home)), real(t.dir));
        try {
          if (project && existsSync(project.dir)) await removeThread(project.dir, t.name, t.dir);
          // The project folder moved: its threads' own folders here still go (#443).
          else if (own && !own.startsWith("..") && !isAbsolute(own))
            await removeThreadFolder(t.dir);
        } catch (error) {
          console.error(`mockingbird: deleting a thread: ${(error as Error).message}`);
          throw new Refuse(409, "The thread couldn't be fully deleted. Try again.");
        }
        turns.forget(t.id);
        ctx.ws.deleteThread(t.id);
      } finally {
        deleting.delete(t.id);
      }
      ctx.changed();
    },
  };
}
