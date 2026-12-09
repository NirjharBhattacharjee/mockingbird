import { existsSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { removeThread, removeThreadFolder } from "@mockingbird/versions";
import type { Drafts } from "./draft.ts";
import { threadsHome } from "./projects.ts";
import { type Context, Refuse, type Runs } from "./runs.ts";

/**
 * Deleting a thread (#410). While one is being deleted nothing else may
 * start in it: a message sent meanwhile is refused (#443).
 */
export function deleter(ctx: Context & { home: string }, turns: Runs, drafts: Drafts) {
  const deleting = new Set<string>();
  const busy = (id: string) => {
    if (turns.running(id) || turns.waiting(id)) {
      throw new Refuse(409, "Stop the agent before deleting this thread.");
    }
  };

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
        const project = ctx.ws.project(t.projectId);
        const own = relative(threadsHome(ctx.home), t.dir);
        try {
          if (project && existsSync(project.dir)) removeThread(project.dir, t.name);
          // The project folder moved: its threads' own folders here still go (#443).
          else if (own && !own.startsWith("..") && !isAbsolute(own)) removeThreadFolder(t.dir);
        } catch (error) {
          console.error(`mockingbird: deleting a thread: ${(error as Error).message}`);
          throw new Refuse(409, "This thread's folder couldn't be deleted, so nothing was.");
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
