import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { load, save } from "./file.ts";
import type { Effects, Project } from "./types.ts";
import { attached } from "./types.ts";

/**
 * `file`, a new project that's a copy of the one in `from`, to make another version of a video
 * with (#970). What's named from `from`'s folder is named from the new one. The user's yes to the
 * graphics isn't carried, since they haven't seen this one. `name` says how the new file names
 * the source at a whole path, where a relative path won't do (a thread). Returns what was left out.
 */
export function copy(from: string, file: string, name?: (full: string) => string): string[] {
  if (existsSync(file)) {
    throw new Error(`${file} is already there, so nothing was copied: \`from\` makes a new file.`);
  }
  const { project, created } = load(from);
  if (created) throw new Error(`No project at ${from} to copy.`);
  const notes: string[] = [];
  const [was, now] = [real(dirname(from)), real(dirname(file))];
  const { look } = project;
  if (look && was !== now) {
    // A look is kept with its own video: named from another folder, no version would hold it.
    delete project.look;
    notes.push("The look wasn't copied: set it again if this version uses one.");
  } else if (look) {
    delete look.approved;
    delete look.skipped;
    delete look.by;
  }
  const moved = (p: string) => (isAbsolute(p) ? p : pathFrom(now, resolve(was, p)));
  if (name) rename(project, (p) => name(resolve(was, p)));
  else if (was !== now) rename(project, moved);
  save(file, project);
  return notes;
}

/** `path` from `dir`, with the slashes a project file has on every system. */
const pathFrom = (dir: string, path: string) => relative(dir, path).replaceAll("\\", "/");

/** The folder `dir` really is, or as written while it isn't there yet. */
function real(dir: string): string {
  try {
    return realpathSync.native(dir);
  } catch {
    const up = dirname(dir);
    return up === dir ? dir : resolve(real(up), relative(up, dir));
  }
}

/** Every path `p` names, put through `to`. */
function rename(p: Project, to: (path: string) => string) {
  const effects = (list?: Effects) => {
    for (const e of list ?? []) if (typeof e.file === "string") e.file = to(e.file);
  };
  for (const x of [...p.clips, ...(p.words ?? [])]) x.path = to(x.path as string);
  for (const x of attached(p)) {
    if ("path" in x && x.path !== undefined) x.path = to(x.path);
    if ("generator" in x && x.generator) x.generator.generator = to(x.generator.generator);
  }
  for (const x of [...p.clips, ...p.inserts, ...(p.adjust ?? [])]) effects(x.effects);
}
