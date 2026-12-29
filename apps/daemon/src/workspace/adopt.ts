import {
  accessSync,
  constants,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Workspace, WorkspaceProject } from "@mockingbird/store";
import { load, save } from "@mockingbird/timeline";
import {
  holdsMore,
  initSteps,
  kept,
  ownCopySteps,
  projectIdSteps,
  projectOfSteps,
  putThreadsBack,
  relinkThreads,
  repoKey,
  runInRepo,
  runSync,
  type Steps,
  saveSteps,
  shared,
} from "@mockingbird/versions";
import { idOf, isA, undo, videos } from "./projects.ts";
import { denied, UNREADABLE_FOLDER } from "./refuse.ts";
import { Refuse } from "./runs.ts";

/**
 * Open a folder: adds a folder that already holds an edit as a project. It versions the
 * folder as it is and lists it, and nothing in it moves. It refuses what `initProject`
 * refuses (a folder in someone's own repository, one with projects in it, Desktop or
 * Documents themselves), and a folder that can't be versioned is left as it was.
 * A project whose folder was moved or renamed is the same project at its new place; a
 * copy of one that's still there is a project of its own. An archived project whose
 * folder is added again is back in the list.
 */
export const adoptProject = (ws: Workspace, typed: string) =>
  // With no queue to keep to, the steps always end with a project.
  reopen(ws, runSync(adoptSteps(ws, place(typed))) as WorkspaceProject);

export const NOT_THAT_PROJECT =
  "That isn't this project's folder. Pick the folder it was moved or renamed to.";

/** The server's opens under way, by their folder's `repoKey` (#642). */
const opening = new Map<string, Promise<unknown>>();

/** Whether one of two folders, given by `repoKey`, is the other or inside it. */
const nested = (a: string, b: string) =>
  [relative(a, b), relative(b, a)].some((r) => !/^\.\.([\\/]|$)/.test(r) && !isAbsolute(r));

/**
 * `adoptProject` for the server (#638): its git runs, `add -A` of a folder that can be large
 * among them, don't hold the server's one thread, and they keep to the folder's repository's
 * queue, so no other request's git runs there meanwhile. Which repository that is, git says
 * only once asked: a folder inside another project waits again in that project's queue.
 */
export async function adoptProjectAsync(
  ws: Workspace,
  typed: string,
  find?: string,
): Promise<WorkspaceProject> {
  const folder = place(typed);
  const key = repoKey(folder);
  // An open under way of a folder this one is in, or that's in it, finishes first. Neither a
  // project yet, git can't say they're one, and both would become projects, the outer holding
  // the inner's `.git` (#642). Each waits only for opens that started before it.
  const first = [...opening].filter(([k]) => nested(k, key)).map(([, p]) => p);
  const run = Promise.allSettled(first).then(() => inQueue(ws, folder, find));
  opening.set(key, run);
  try {
    return await run;
  } finally {
    if (opening.get(key) === run) opening.delete(key);
  }
}

async function inQueue(ws: Workspace, folder: string, find?: string): Promise<WorkspaceProject> {
  let queue = realpathSync.native(folder);
  // The folder's own queue, its project's, and its own again if that project's `.git` went
  // away meanwhile. Past that, other work keeps moving it.
  for (let pass = 0; pass < 3; pass++) {
    const p = await runInRepo(queue, adoptSteps(ws, folder, queue, find));
    if (typeof p !== "string") return reopen(ws, p);
    queue = p;
  }
  throw new Refuse(409, `${folder} is being opened another way. Try again once that's done.`);
}

/** The folder the user picked, with `~` read as the home folder. Throws when it isn't one that can be read. */
function place(typed: string): string {
  // The page's dialog takes a path as it's typed, and no shell has read its `~` as the home folder.
  // Joined, so on Windows the rest takes the home folder's separators.
  const folder = /^~(?=$|[/\\])/.test(typed) ? join(homedir(), typed.slice(1)) : typed;
  let refused = false;
  try {
    if (statSync(folder).isDirectory()) {
      // Before the listing: on a Mac, listing Desktop or Documents asks the user for access.
      refused = shared(folder);
      if (refused) throw new Refuse(400, holdsMore(folder));
      // Listed as well as asked: Windows and a Mac's privacy settings refuse only the listing.
      accessSync(folder, constants.R_OK | constants.X_OK);
      readdirSync(folder);
      return folder;
    }
  } catch (error) {
    if (refused) throw error;
    if (denied((error as NodeJS.ErrnoException).code)) throw new Refuse(400, UNREADABLE_FOLDER);
  }
  throw new Refuse(400, `${folder} isn't a folder.`);
}

/** `videos`, a folder inside `top` that can't be read named: the user picked `top`, not it. */
function listed(top: string) {
  try {
    return videos(top);
  } catch (error) {
    const { code, path } = error as NodeJS.ErrnoException;
    if (!denied(code) || !path || path === top) throw error;
    const inner = relative(top, path);
    throw new Refuse(
      400,
      `The ${inner} folder inside it can't be read. Allow mockingbird to open it, or pick another folder.`,
    );
  }
}

/** Opening an archived project's folder again is how the user gets it back. */
function reopen(ws: Workspace, p: WorkspaceProject): WorkspaceProject {
  if (p.archivedAt === undefined) return p;
  ws.archiveProject(p.id, false);
  return ws.project(p.id) ?? p;
}

/** A project file as it was before `anchor` rewrote it, and as `anchor` left it, once it has. */
type Anchored = { file: string; had: Buffer; now?: Buffer };

/**
 * Makes a project file's paths that point outside the project folder
 * absolute. A thread is a copy of the edit somewhere else, and `../x.mp4`
 * would point at nothing from there. A file it changes goes in `into` before it's written, so a
 * write that fails partway is put back too.
 */
function anchor(file: string, top: string, into: Anchored[]): void {
  const { project } = load(file);
  const dir = dirname(file);
  let changed = false;
  const fix = <T extends { path?: string }>(x: T): T => {
    if (!x.path || isAbsolute(x.path)) return x;
    const full = resolve(dir, x.path);
    const rel = relative(top, full);
    if (!rel.startsWith("..") && !isAbsolute(rel)) return x; // inside the project
    changed = true;
    return { ...x, path: full };
  };
  // ponytail: clips, b-roll and sounds. A LUT or a page outside the folder stays relative; add it when one turns up.
  const next = {
    ...project,
    clips: project.clips.map(fix),
    inserts: project.inserts.map(fix),
    audio: project.audio.map(fix),
  };
  if (!changed) return;
  const a: Anchored = { file, had: readFileSync(file) };
  into.push(a);
  save(file, next);
  a.now = readFileSync(file);
}

/**
 * Puts back a project file `anchor` rewrote, unless something else has written it since.
 * One that can't be put back never hides why the folder couldn't be added.
 */
function putBack({ file, had, now }: Anchored): void {
  try {
    if (now === undefined || readFileSync(file).equals(now)) writeFileSync(file, had);
  } catch {
    // Gone or unreadable: nothing of ours to put back.
  }
}

/**
 * `initSteps`, its refusals that quote the folder the user picked made a `Refuse`, so a folder
 * with "git" in its name is said as it is (#958). Its other errors are left as they are.
 */
function* started(folder: string): Steps<string> {
  try {
    return yield* initSteps(folder);
  } catch (error) {
    const { message } = error as Error;
    const said = [" holds more than one thing. ", " already has projects in it. "];
    if (said.some((s) => message.startsWith(folder + s))) throw new Refuse(400, message);
    throw error;
  }
}

/**
 * The steps of Open a folder. Given the `queue` they're run in, they end with the folder's
 * project's top instead when it's another repository's, before writing anything. With `find`,
 * the id of a lost project, a folder that isn't that project's is refused, also before.
 */
function* adoptSteps(
  ws: Workspace,
  folder: string,
  queue?: string,
  find?: string,
): Steps<WorkspaceProject | string> {
  const real = realpathSync.native(folder);
  if (find) {
    // It says so when git won't read the folder: that may well be the project's (#1355).
    yield* projectOfSteps(real);
    if ((yield* projectIdSteps(real)) !== find) throw new Refuse(400, NOT_THAT_PROJECT);
  }
  // A project in the list, however deep in the folder: `initProject` looks three folders down.
  const holds = ws.projects(true).some((p) => {
    const inner = relative(real, p.dir);
    return (
      inner !== "" &&
      !/^\.\.([\\/]|$)/.test(inner) &&
      !isAbsolute(inner) &&
      existsSync(join(p.dir, ".git"))
    );
  });
  if (holds) {
    throw new Refuse(400, `${folder} already has projects in it. Open one of them instead.`);
  }
  const fresh = !existsSync(join(real, ".git"));
  const anchored: Anchored[] = [];
  let was: ReturnType<typeof kept> | undefined;
  let saved = false;
  try {
    const top = yield* started(folder);
    // Only an existing project's top differs from the folder, and finding it wrote nothing,
    if (queue !== undefined && repoKey(top) !== repoKey(queue)) {
      // Unless that project's versions were taken away meanwhile and `initSteps` versioned
      // this folder instead: the next pass, in this folder's own queue, starts it again.
      if (fresh) undo(join(real, ".git"));
      return top;
    }
    // A thread's folder keeps its versions in its project's, so its `.git` is a file (#443).
    if (isA(join(top, ".git"), "isFile")) {
      throw new Refuse(
        400,
        "That folder belongs to one of your threads. Open the project's own folder instead.",
      );
    }
    // The project's own folder, or one inside it, is that project: never a copy of it (#410).
    const known = ws.project(top);
    if (known) return known;
    putThreadsBack(top);
    let id = yield* idOf(top);
    const twin = ws.project(id);
    if (twin && !existsSync(twin.dir)) {
      relinkThreads(top);
      return ws.moveProject(id, top);
    }
    if (!fresh) was = kept(top);
    if (twin) id = yield* ownCopySteps(top);
    for (const { file } of listed(top)) anchor(file, top, anchored);
    yield* saveSteps(top, "Added to mockingbird");
    saved = true; // What's staged is now the version just saved: putting it back unstages it.
    const added = ws.addProject({ id, name: basename(top), dir: top });
    was?.done();
    return added;
  } catch (error) {
    // The folder is left as the user had it: their project files as they were, a repository
    // that was there with what's staged, its settings and its threads as they were (#642), and
    // versions started in it just now taken away. Left there, they'd make every folder inside
    // it part of a project that isn't in the list. Nothing else of theirs is touched.
    const back = was?.failed();
    for (const a of anchored) putBack(a);
    back?.({ index: !saved });
    // `mockingbird projects add` runs outside the server's queue: if it versioned this
    // folder after `fresh` was looked at, its `.git` goes too.
    if (fresh) undo(join(real, ".git"));
    throw error;
  }
}
