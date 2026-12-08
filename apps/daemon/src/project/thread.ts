import { realpathSync } from "node:fs";
import path, { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { mockingbirdHome } from "../runtime.ts";

/**
 * Renders made in a workspace thread (#397). The page beside the
 * conversation shows the renders made beside the thread's project files, so
 * a render of footage on its own, or of a project file somewhere else, is
 * one the user never sees.
 */

/**
 * The thread folder this engine works in: MOCKINGBIRD_THREAD, which the
 * workspace gives the engine it hands its agents, or the thread folder the
 * engine was started in (`<home>/threads/<project>/<thread>`), which is how
 * the engine of the user's own plugin, started by the same agent, finds it.
 */
export function threadOf(
  env = process.env,
  cwd = process.cwd(),
  p: path.PlatformPath = path,
): string | undefined {
  if (env.MOCKINGBIRD_THREAD) return env.MOCKINGBIRD_THREAD;
  const threads = p.join(mockingbirdHome(env), "threads");
  // On Windows a folder on another drive has no relative path: `relative`
  // gives it back absolute (`D:\a\b`), so check the whole result.
  const rel = p.relative(threads, p.resolve(cwd));
  if (rel === "" || rel === ".." || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel))
    return undefined;
  const [project, thread] = rel.split(p.sep);
  if (!project || !thread) return undefined;
  return p.join(threads, project, thread);
}

/** Where `path` really is: through a link in its folder, such as a thread's `footage/`. */
function real(path: string): string {
  try {
    return join(realpathSync.native(dirname(path)), basename(path));
  } catch {
    return resolve(path); // a folder that isn't there yet links nowhere
  }
}

const inside = (dir: string, path: string) => {
  const rel = relative(real(dir), real(path));
  // A folder may be named "..drafts", so only ".." itself leads out.
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * Refuses a render in a thread that the user wouldn't see: anything but one
 * of the thread's project files, or a file put outside the thread.
 */
export function renderInThread(project: string | undefined, out: string | undefined): void {
  const thread = threadOf();
  if (!thread) return;
  if (project === undefined || !inside(thread, project)) {
    throw new Error(
      `This folder is a conversation in mockingbird's workspace, and the user only sees renders of its project files. Put the cut in this folder's project file, ${join(thread, "videos", "<name>", "project.json")}, with \`edit\`, then render that file with \`project\`.`,
    );
  }
  if (out !== undefined && !inside(thread, out)) {
    throw new Error(
      "In mockingbird's workspace a render stays in the conversation's folder, where the user sees it. Leave out `out`, and the render goes beside its project file.",
    );
  }
}
