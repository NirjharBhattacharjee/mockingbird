import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { openWorkspace, type Workspace, type WorkspaceProject } from "@mockingbird/store";
import { edit, load, NEWER, type Project } from "@mockingbird/timeline";
import { read } from "@mockingbird/timeline/changes";
import {
  initSteps,
  projectIdSteps,
  projectOfSteps,
  runInRepo,
  runSync,
  type Steps,
  saveSteps,
  Told,
} from "@mockingbird/versions";
import { folderName } from "@mockingbird/wire";
import { mockingbirdHome } from "../runtime.ts";
import { Refuse } from "./runs.ts";

/**
 * The workspace's projects (#372). A project is one folder: its footage,
 * its assets, one video or several, and its renders. Only `videos/` is
 * versioned; the rest is the library every thread reads.
 */

/** The folders a new project has. */
export const FOLDERS = [
  "footage",
  "assets/fonts",
  "assets/pictures",
  "assets/music",
  "videos",
  "renders",
];

/** `workspace.db`, in mockingbird's home. */
export function workspaceDb(home = mockingbirdHome()): Workspace {
  mkdirSync(home, { recursive: true });
  return openWorkspace(join(home, "workspace.db"));
}

/** What a project whose folder is gone answers (#415). */
export const FOLDER_GONE =
  "This project's folder can't be found. If it was moved, open it from where it is now with Open a folder.";

/** Where threads are kept: outside every project folder, and outside `.git`. */
export const threadsHome = (home = mockingbirdHome()) => join(home, "threads");

/**
 * Where a new project goes unless told: Movies on a Mac, Videos elsewhere.
 * Joined, never read, and not Documents or Desktop: touching those makes
 * macOS ask the user for access. `MOCKINGBIRD_PROJECTS` moves it, as
 * `MOCKINGBIRD_HOME` moves the rest, so a test never writes in the user's.
 */
export const projectsHome = () =>
  process.env.MOCKINGBIRD_PROJECTS ??
  join(homedir(), process.platform === "darwin" ? "Movies" : "Videos", "mockingbird");

/** The most bytes a file system takes in one folder's name. */
const NAME_MAX = 255;
const TOO_LONG = "That name is too long. Use a shorter one.";

/** Takes away what a project that couldn't be made left. One that won't go never hides why it couldn't. */
export const undo = (path: string) => {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // Still there: the reason the project wasn't made is what the user is told.
  }
};

export const isA = (path: string, what: "isFile" | "isDirectory") =>
  statSync(path, { throwIfNoEntry: false })?.[what]() ?? false;

export type Video = { name: string; file: string };

/** Project files read so far, by path, with the size and time they had then. */
const parsed = new Map<string, { size: number; at: number; project: Project | undefined }>();
/** How many project files `readProject` keeps; past that the one read longest ago goes. */
const KEPT = 256;

const freeze = <T>(x: T): T => {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    for (const v of Object.values(x)) freeze(v);
    Object.freeze(x);
  }
  return x;
};

/**
 * The project in `file`, or undefined when it isn't one. Parsed again only
 * when its size or time changes, so a page that asks often costs a stat.
 * Frozen: it's shared by every caller. Throws when the file can't be read.
 */
export function readProject(file: string): Project | undefined {
  const s = statSync(file, { throwIfNoEntry: false });
  if (!s) {
    parsed.delete(file);
    return read(readFileSync(file, "utf8")); // throws as a read of a missing file does
  }
  const had = parsed.get(file);
  if (had && had.size === s.size && had.at === s.mtimeMs) return had.project;
  const project = freeze(read(readFileSync(file, "utf8")));
  parsed.delete(file);
  parsed.set(file, { size: s.size, at: s.mtimeMs, project });
  if (parsed.size > KEPT) parsed.delete(parsed.keys().next().value as string);
  return project;
}

/** The video whose project file is `f`, in `videos/<name>/` or, with no `name`, at the top. */
export function videoName(f: string, name?: string): string {
  const own = basename(f, ".json");
  return name === undefined ? own : f === "project.json" ? name : `${name} (${own})`;
}

/** A project's videos: each project file in `videos/<name>/`, and any at the top of a folder added as it was. */
export function videos(dir: string): Video[] {
  const out: Video[] = [];
  const look = (folder: string, name?: string) => {
    for (const f of readdirSync(folder).sort()) {
      const file = join(folder, f);
      // A folder called x.json, or a link whose file is gone, isn't a video.
      if (!f.endsWith(".json") || !isA(file, "isFile")) continue;
      if (!readProject(file)) continue;
      out.push({ name: videoName(f, name), file });
    }
  };
  const inVideos = join(dir, "videos");
  if (existsSync(inVideos)) {
    for (const d of readdirSync(inVideos).sort()) {
      if (isA(join(inVideos, d), "isDirectory")) look(join(inVideos, d), d);
    }
  }
  look(dir);
  return out;
}

/**
 * The videos in `videos/<name>/` whose project file can't be read (#415).
 * `videos` leaves them out: elsewhere a JSON file that isn't a project file
 * is some other file, but there it's a damaged video.
 */
export function damagedVideos(dir: string): string[] {
  const inVideos = join(dir, "videos");
  if (!existsSync(inVideos)) return [];
  return readdirSync(inVideos)
    .sort()
    .filter((d) => {
      const file = join(inVideos, d, "project.json");
      if (!isA(file, "isFile")) return false;
      try {
        return !readProject(file);
      } catch {
        return true; // a file that can't be read is as damaged as one that isn't a project file
      }
    });
}

export const NEWER_SAID =
  "A newer mockingbird may have made this video. Update this one, then try again. Nothing was changed.";

/** What a change by hand hears of a video `videos` doesn't list. */
export const noVideo = (dir: string, name: unknown) =>
  typeof name === "string" && damagedVideos(dir).includes(name) && fromNewer(dir, name)
    ? NEWER_SAID
    : "That video isn't in this thread. Reload the page.";

/** Whether a damaged video may only be a newer mockingbird's: a field this one doesn't know (#1160). */
export function fromNewer(dir: string, name: string): boolean {
  try {
    load(join(dir, "videos", name, "project.json"));
    return false;
  } catch (error) {
    return (error as Error).message.includes(NEWER);
  }
}

/** A new, empty video in the project, saved as a version. Returns its project file. `clean` is a folder name in a new project. */
function* addVideoSteps(dir: string, clean: string): Steps<string> {
  const file = join(dir, "videos", clean, "project.json");
  edit(file, []);
  yield* saveSteps(dir, `Video ${clean} added`);
  return file;
}

/** The id of the project at `top`, to list it by. Never an empty one: every project without would be the same one (#1355). */
export function* idOf(top: string): Steps<string> {
  const id = yield* projectIdSteps(top);
  if (id) return id;
  throw new Told(
    "That project's own settings can't be read, so it wasn't added. Run `mockingbird doctor` to see what's missing.",
  );
}

/** A new project folder in `parent`, with its first video, versioned and listed. */
export const createProject = (ws: Workspace, name: string, parent?: string) =>
  runSync(newProject(ws, name, parent));

/**
 * `createProject` for the server, its git runs off the server's one thread (#629) and in the
 * new folder's queue (#638), so an Open a folder of it can't run git there at the same time.
 * Of two at once only one makes the folder, and nothing else knows the project until it's listed.
 */
export const createProjectAsync = (ws: Workspace, name: string, parent = projectsHome()) =>
  runInRepo(join(parent, folderName(name)), newProject(ws, name, parent));

function* newProject(
  ws: Workspace,
  name: string,
  parent = projectsHome(),
): Steps<WorkspaceProject> {
  const clean = folderName(name);
  if (!clean) throw new Refuse(400, "Give the project a name.");
  // Said here, in words, before the file system says it with the whole path (#412).
  if (Buffer.byteLength(clean) > NAME_MAX) throw new Refuse(400, TOO_LONG);
  const dir = join(parent, clean);
  const taken = () =>
    new Refuse(
      400,
      `There's already a folder called ${clean}. Pick another name, or open that folder.`,
    );
  if (existsSync(dir)) throw taken();
  // A folder inside a project is part of that project, so a new one there would change it.
  let exists = parent;
  while (!existsSync(exists) && dirname(exists) !== exists) exists = dirname(exists);
  const around = yield* projectOfSteps(exists);
  if (around) {
    throw new Refuse(
      400,
      `That folder is inside the project ${basename(around)}. Pick a folder that isn't in a project.`,
    );
  }
  try {
    // Made here or not at all: a folder someone else made since the look above is theirs,
    // and a failure below must never take it away.
    mkdirSync(parent, { recursive: true });
    mkdirSync(dir);
  } catch (error) {
    const { code, path } = error as NodeJS.ErrnoException;
    if (code === "EEXIST" && path === dir) throw taken();
    if (code === "ENAMETOOLONG") throw new Refuse(400, TOO_LONG);
    throw error;
  }
  try {
    for (const f of FOLDERS) mkdirSync(join(dir, f), { recursive: true });
    const top = yield* initSteps(dir);
    yield* addVideoSteps(top, clean);
    return ws.addProject({ id: yield* idOf(top), name: clean, dir: top });
  } catch (error) {
    // Nothing was there before, so a project that couldn't be made leaves nothing: a folder
    // left half made would hold the name, and the next try would be told it's taken.
    undo(dir);
    // A short name can still make a path longer than the system takes.
    if ((error as NodeJS.ErrnoException).code === "ENAMETOOLONG") throw new Refuse(400, TOO_LONG);
    throw error;
  }
}

/** The project `which` names: its id, its folder, or its name. */
export function findProject(ws: Workspace, which: string): WorkspaceProject {
  const folder = existsSync(which) ? realpathSync.native(which) : which;
  const found =
    ws.project(which) ??
    ws.project(folder) ??
    ws.projects(true).find((p) => p.name.toLowerCase() === which.toLowerCase());
  if (!found) throw new Error(`No project called ${JSON.stringify(which)}.`);
  return found;
}
