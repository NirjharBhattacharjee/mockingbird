import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path, { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ProjectLook } from "@mockingbird/timeline";
import { lookName, threadDir } from "@mockingbird/versions";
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
  // A home reached through a link (macOS's /tmp, say) is compared where it really is.
  const threads = realDir(p.join(mockingbirdHome(env), "threads"), p);
  // On Windows a folder on another drive has no relative path: `relative`
  // gives it back absolute (`D:\a\b`), so check the whole result.
  const rel = p.relative(threads, realDir(cwd, p));
  if (rel === "" || rel === ".." || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel))
    return undefined;
  const [project, thread] = rel.split(p.sep);
  if (!project || !thread) return undefined;
  return p.join(threads, project, thread);
}

function realDir(dir: string, p: path.PlatformPath): string {
  try {
    return realpathSync.native(dir);
  } catch {
    return p.resolve(dir);
  }
}

/**
 * Where `path` really is, through any link on the way, the file's own too:
 * the nearest part that exists, resolved, with the rest added back on.
 */
function real(path: string): string {
  let at = resolve(path);
  let rest = "";
  for (;;) {
    try {
      return join(realpathSync.native(at), rest);
    } catch {
      const up = dirname(at);
      if (up === at) return resolve(path);
      rest = join(basename(at), rest);
      at = up;
    }
  }
}

/** The folders the page never looks in for renders: the same ones as workspace/video.ts, which can't be imported here. */
const SKIP = new Set(["footage", "assets", ".git", "node_modules"]);

/** `path`, already resolved, from the folder `dir`, folder by folder, or nothing when it isn't inside it. */
function within(dir: string, path: string): string[] | undefined {
  const rel = relative(real(dir), path);
  // A folder may be named "..drafts", so only ".." itself leads out.
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  return rel.split(sep);
}

/**
 * Whether `project` is one of the thread's project files: one the page lists,
 * by its own name, at the top of the thread or in videos/<name>/. A link
 * there is fine while it leads inside the thread. The page lists .json
 * files only, and never shows a render from a folder it skips.
 */
function threadsOwn(thread: string, project: string): boolean {
  const at = within(thread, join(real(dirname(project)), basename(project)));
  const listed =
    at?.at(-1)?.endsWith(".json") &&
    (at.length === 1 || (at.length === 3 && at[0] === "videos" && !SKIP.has(at[1] as string)));
  return !!listed && !!within(thread, real(project));
}

/**
 * Refuses a render in a thread that the user wouldn't see: anything but one
 * of the thread's project files, or a file put where the page doesn't look.
 */
export function renderInThread(project: string | undefined, out: string | undefined): void {
  const thread = threadOf();
  if (!thread) return;
  if (!project || !threadsOwn(thread, project)) {
    throw new Error(
      `This folder is a conversation in mockingbird's workspace, and the user only sees renders of its project files. Put the cut in this folder's project file, ${join(thread, "videos", "<name>", "project.json")}, with \`edit\`, then render that file with \`project\`.`,
    );
  }
  const to = out === undefined ? [] : within(thread, real(out));
  if (!to || to.slice(0, -1).some((folder) => SKIP.has(folder))) {
    throw new Error(
      "In mockingbird's workspace a render stays in the conversation's folder, where the user sees it. Leave out `out`, and the render goes beside its project file.",
    );
  }
}

/**
 * Refuses an edit in a thread of anything but one of its project files
 * (#400). The project folder's own project file changes only when the user
 * keeps a version, and an agent that reached it through the thread's
 * footage link took it for the place to edit, and once deleted it.
 */
export function editInThread(project: string): void {
  const thread = threadOf();
  if (!thread || threadsOwn(thread, project)) return;
  const parts = resolve(project).split(sep);
  const name = parts.at(-3) === "videos" ? (parts.at(-2) as string) : "<name>";
  const mine = join(thread, "videos", name, "project.json");
  const whose = projectsOwn(thread, project)
    ? "It's the project's own copy of the video, which changes only when the user keeps a version: leave it as it is, and never delete it."
    : "It's outside this conversation's folder.";
  throw new Error(
    `This folder is a conversation in mockingbird's workspace, and ${project} isn't one of its project files. ${whose} Make the change in this conversation's copy, ${mine}, with \`edit\`.`,
  );
}

/** Whether `file` is in the project folder the thread was made from. */
function projectsOwn(thread: string, file: string): boolean {
  try {
    return !!within(threadDir(thread, ""), real(file));
  } catch {
    return false; // a thread made some other way, or no git: the plainer sentence
  }
}

/**
 * Refuses, in a thread, a tool that would write outside the thread's folder
 * (#457): a render anywhere the page doesn't look, or another file (a page's
 * copy, a built look, the version a page saves) outside the thread. What it
 * only reads, such as footage through the thread's link, isn't checked.
 */
export function writeInThread(
  tool: string,
  { renders, files = [] }: { renders: string[]; files?: string[] },
  use: string,
): void {
  const thread = threadOf();
  if (!thread) return;
  const at = (file: string) => within(thread, real(file));
  const outside =
    renders.find(
      (file) =>
        at(file)
          ?.slice(0, -1)
          .some((folder) => SKIP.has(folder)) ?? true,
    ) ?? files.find((file) => !at(file));
  if (outside === undefined) return;
  throw new Error(
    `This folder is a conversation in mockingbird's workspace, and \`${tool}\` writes only in this folder, where the user sees what it makes, and ${outside} isn't in it. ${use} in ${join(thread, "videos", "<name>")}.`,
  );
}

/**
 * Whether two files hold the same bytes: each thread's own copy of a file the versions hold.
 * ponytail: read whole, so only up to 64 MB; a bigger pair counts as two files and keeps its path.
 */
function sameBytes(a: string, b: string): boolean {
  try {
    const size = statSync(a).size;
    if (size !== statSync(b).size || size > 64 << 20) return false;
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

/** `path` from `dir`, folder by folder, compared as written; nothing when it isn't inside it. */
function under(dir: string, path: string): string[] | undefined {
  const rel = relative(dir, path);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  return rel.split(sep);
}

/**
 * `inside`, a path in `thread`, as the project file `file` names it from its own folder. The
 * file's folder and the thread are read through any link on the way first: the file as the
 * agent wrote it and the thread as mockingbird knows it can be two spellings (`/tmp` and
 * `/private/tmp`), and the path between those climbs to the root and back down through the
 * thread's folder. `inside` is left as written: `footage/` is a link, and is named as one.
 */
const between = (file: string, thread: string, inside: string) =>
  relative(real(dirname(file)), join(real(thread), inside))
    .split(sep)
    .join("/");

/** Each thread's project folder, as git said it: one `git worktree list` a thread, not one a path (#585). */
const projects = new Map<string, string>();

/**
 * How a thread's project file `file` should name the source `path` (#559):
 * from its own folder (`../../footage/talk.mp4`) when the source is in the
 * thread. An agent names footage by its whole path through the thread's
 * folder, and a project file that kept that would name the thread's folder
 * in the project's own copy and in every other thread once the user keeps
 * the edit: no stills there, and a broken video when the thread is deleted.
 * A path through another thread of the project, or to where a thread's link
 * leads in the project's folder, is the same file here and is named the same
 * way, and so is one written from the thread's folder (`footage/talk.mp4`),
 * which `render` would look for beside the project file and not find.
 * Anything else, and any path outside a thread, stays as it came.
 */
export function portable(file: string, path: string): string {
  const thread = threadOf();
  if (!thread) return path;
  if (!isAbsolute(path)) {
    // `footage/talk.mp4`, as the agent sees it from the thread's folder, where it works.
    // The project file reads a path from its own folder, where that one names nothing.
    const mine = resolve(dirname(file), path);
    const seen = join(thread, path);
    if (existsSync(mine) || !existsSync(seen)) return path;
    return between(file, thread, path);
  }
  // A network share is left as it came, and never looked at: that would be a call out.
  if (isShare(path)) return path;
  const full = resolve(path);
  // The same file by another way in, or one that's gone and has its twin here. Another thread's
  // own file of that name (a render it made) is a different file, and keeps its path.
  const here = (parts?: string[]) => {
    if (!parts || !existsSync(join(thread, ...parts))) return undefined;
    const twin = join(thread, ...parts);
    return !existsSync(full) || real(twin) === real(full) || sameBytes(twin, full)
      ? parts
      : undefined;
  };
  // Where in the project folder the source is, asked of git only when nothing else found it.
  const inProject = () => {
    let dir = projects.get(thread);
    if (dir === undefined) {
      try {
        dir = threadDir(thread, "");
        projects.set(thread, dir);
      } catch {
        // A thread made some other way, or no git: only its own folder is known. Not kept,
        // so a later call asks again.
      }
    }
    return dir === undefined ? undefined : within(dir, real(full));
  };
  const parts =
    under(thread, full) ??
    under(real(thread), full) ??
    here(under(dirname(thread), full)?.slice(1)) ??
    here(under(real(dirname(thread)), full)?.slice(1)) ??
    here(inProject());
  if (!parts || parts.length === 0) return path;
  return between(file, thread, join(...parts));
}

/** A network share, which is never looked at: that would be a call out. */
const isShare = (path: string) =>
  process.platform === "win32" && /^[\\/]{2}(?![?.][\\/][a-z]:)/i.test(path);

/**
 * How the thread's project file `file` names its look `look` when a version can hold it: from
 * its own folder, where the look really is, whatever link or thread the path went through.
 * Undefined for any other look, which would be lost with the thread (#865).
 */
function heldLook(file: string, look: string): string | undefined {
  const thread = threadOf();
  const path = portable(file, look);
  if (!thread || isShare(path)) return;
  const [top, folder] = [real(thread), real(dirname(file))];
  const named = resolve(dirname(file), path);
  const at = relative(folder, join(real(dirname(named)), basename(named)));
  return lookName(top, relative(top, folder).split(sep).join("/"), at) && at.split(sep).join("/");
}

/** `look` with its file named as `heldLook` names it. One with no file, or that no version can hold, is as it came. */
export const portableLook = (file: string, look: ProjectLook): ProjectLook =>
  typeof look.file === "string" ? { ...look, file: heldLook(file, look.file) ?? look.file } : look;

/**
 * Refuses, in a thread, setting a look that no version would hold, so the next conversation
 * wouldn't have it (#865). A look the file already has stays, and the file takes other edits.
 */
export function lookInThread(file: string, ops: unknown[]): void {
  if (!threadOf()) return;
  for (const op of ops as ({ look?: ProjectLook } | null)[]) {
    const look = op?.look?.file;
    if (typeof look !== "string" || heldLook(file, look)) continue;
    throw new Error(
      `The look ${look} isn't in its video's own folder, so it would be lost with this conversation. Move it, with what it imports, into ${dirname(file)} or a folder in there that isn't hidden or a link, and set \`look\` again with the new path.`,
    );
  }
}

/**
 * `ops` for the thread's project file `file`, with every source named as
 * `portable` names it, and a `relink` first for each source the file already
 * names another way, so one edit mends an older project. `paths` are the
 * sources the file names, fixed words' too: a relink moves a source's fixes
 * with it (#608). The look's file is named the same way, whether an op sets it or the file
 * already has it as `look` (#865): kept by its whole path, it was lost with the thread. One no
 * version can hold is left as it was saved: where it is, it's still found.
 */
export function portableOps(
  file: string,
  ops: unknown[],
  paths: string[],
  look?: ProjectLook,
): unknown[] {
  if (!threadOf() || ops.length === 0) return ops;
  const mended: object[] = [...new Set(paths)].flatMap((from) => {
    const to = portable(file, from);
    return to === from ? [] : [{ op: "relink", from, to }];
  });
  const drawn = look && portableLook(file, look);
  if (drawn?.file !== look?.file) mended.unshift({ op: "set", look: drawn });
  const named = ops.map((o) => {
    const op = o as { path?: unknown; look?: ProjectLook | null } | null;
    if (typeof op?.path === "string") return { ...op, path: portable(file, op.path) };
    return op?.look ? { ...op, look: portableLook(file, op.look) } : o;
  });
  return [...mended, ...named];
}
