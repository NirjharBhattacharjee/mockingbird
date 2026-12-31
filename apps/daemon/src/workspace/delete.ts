import { existsSync, lstatSync, readdirSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { WorkspaceProject, WorkspaceThread } from "@mockingbird/store";
import { NoGit, removeThread, removeThreadFolder } from "@mockingbird/versions";
import type { Drafts } from "./draft.ts";
import { threadsHome } from "./projects.ts";
import { copiesDone } from "./renders.ts";
import { tidySoon } from "./room.ts";
import { type Context, Refuse, type Runs } from "./runs.ts";

/** Refuses while the agent works in the thread `id` or waits on a question there: one busy check for deleting and settling (#913). */
export function stopFirst(turns: Runs, id: string, before: string): void {
  if (turns.running(id) || turns.waiting(id)) {
    throw new Refuse(409, `Stop the agent before ${before}.`);
  }
}

const real = (path: string) => (existsSync(path) ? realpathSync.native(path) : path);

/** Where a Mac and Linux put the drives that are plugged in. */
const DRIVES = ["/Volumes", "/media", "/run/media", "/mnt"];

/**
 * Whether the folder at `dir` was deleted, or moved, rather than being on a drive that's out: it
 * isn't there, and the folder it was in is, with something in it (#1362). A drive that's out takes
 * that one with it, or leaves the folder it's plugged into empty, but for a hidden file such as
 * Finder's. A project can be the whole drive, though, or have an old folder of that name there:
 * among the `drives` the folder it was in has to be on a disk of its own. Anything unclear is a no.
 */
export function folderDeleted(dir: string, drives = DRIVES): boolean {
  const up = dirname(dir);
  try {
    if (up === dir || lstatSync(dir, { throwIfNoEntry: false })) return false;
    if (!readdirSync(up).some((name) => !name.startsWith("."))) return false;
    const area = drives.find((d) => up === d || up.startsWith(`${d}/`));
    return !area || statSync(up).dev !== statSync(area).dev;
  } catch {
    return false;
  }
}

/** Said when it may be on a drive that's out, or its parent folder was deleted with it: there's no telling. */
const MAYBE_OUT =
  "That project's folder can't be found. If it's on a drive, connect the drive first. If not, archive the project instead.";
const STILL_THERE =
  "That project's folder is still there, so it stays in the list. Archive the project instead.";

/**
 * Deleting a thread (#410). While one is being deleted nothing else may
 * start in it: a message sent meanwhile is refused (#443).
 */
export function deleter(ctx: Context & { home: string }, turns: Runs, drafts: Drafts) {
  const deleting = new Set<string>();
  const busy = (id: string) => stopFirst(turns, id, "deleting this thread");

  /** Removes the empty folders the project `id`'s threads were kept in, named after it by `newThread`. */
  function removeEmpty(id: string): void {
    const top = threadsHome(ctx.home);
    try {
      for (const name of readdirSync(top)) {
        const slot = join(top, name);
        if (!name.endsWith(`-${id}`) || !lstatSync(slot).isDirectory()) continue;
        if (!readdirSync(slot).length) rmdirSync(slot);
      }
    } catch {
      // None were ever kept, or one can't be looked into: an empty folder does no harm.
    }
  }

  return {
    /**
     * Takes a project whose folder was deleted off the list, with its threads and their
     * conversations (#1362). Asked again before each thread: a drive plugged in, or the folder opened
     * from where it was moved to, stops it there.
     */
    async removeProject({ id, dir }: WorkspaceProject, ready: (thread: string) => void) {
      const lost = () => {
        if (ctx.ws.project(id)?.dir === dir && folderDeleted(dir)) return;
        throw new Refuse(409, existsSync(ctx.ws.project(id)?.dir ?? dir) ? STILL_THERE : MAYBE_OUT);
      };
      lost();
      for (const t of ctx.ws.threads(id)) {
        stopFirst(turns, t.id, "removing this project");
        ready(t.id);
      }
      for (const t of ctx.ws.threads(id)) {
        lost();
        this.check(t.id);
        await this.remove(t);
      }
      lost();
      ctx.ws.deleteProject(id);
      removeEmpty(id);
      ctx.changed();
    },

    /** Refuses a change to a thread that's being deleted. */
    check(id: string): void {
      if (deleting.has(id)) throw new Refuse(409, "This thread is being deleted.");
    },

    /** `last` is asked once nothing else can change the thread, just before it goes: it refuses by throwing. */
    async remove(t: WorkspaceThread, last?: () => void): Promise<void> {
      busy(t.id);
      deleting.add(t.id);
      try {
        await drafts.stop(t.id);
        busy(t.id); // a message sent before the delete began may have started the agent
        // A finished video may still be being copied out of this folder, which Windows won't remove then.
        await copiesDone();
        // From here on nothing is answered until the thread is gone. What was asked just before is
        // answered first, or it would find no thread (#1417): a busy server gets to it in a few turns.
        for (let n = 0; n < 3; n++) await Bun.sleep(1);
        // A hand edit that began before the delete may have started a draft meanwhile.
        await drafts.stop(t.id);
        last?.();
        const project = ctx.ws.project(t.projectId);
        // Real paths: macOS's temp folder is /var to one and /private/var to another.
        const own = relative(real(threadsHome(ctx.home)), real(t.dir));
        try {
          if (project && existsSync(project.dir)) await removeThread(project.dir, t.name, t.dir);
          // The project folder moved: its threads' own folders here still go (#443).
          else if (own && !own.startsWith("..") && !isAbsolute(own))
            await removeThreadFolder(t.dir);
        } catch (error) {
          if (error instanceof NoGit) throw error; // it says what to install (#1361)
          console.error(`mockingbird: deleting a thread: ${(error as Error).message}`);
          throw new Refuse(409, "The thread couldn't be fully deleted. Try again.");
        }
        turns.forget(t.id);
        ctx.ws.deleteThread(t.id);
        // What its versions held, while the answer goes out. The next start does what this can't yet.
        if (project && existsSync(project.dir)) void tidySoon(project.dir);
      } finally {
        deleting.delete(t.id);
      }
      ctx.changed();
    },
  };
}
